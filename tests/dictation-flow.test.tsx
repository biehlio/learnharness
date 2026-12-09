import React, { act } from "react";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { parseHTML } from "linkedom";
import { DictationBar, finishDictation, useDictation, useDictationTarget, type Dictation } from "../components/dictation.tsx";
import { notifySettingsSaved } from "../components/settings-signal.ts";
import { useDictationLanguage } from "../components/dictation-preference.ts";
import { isDictationActive, useDictationActive } from "../components/dictation-state.ts";
import { QuestionDock } from "../components/question-dock.tsx";
import { DraftShell } from "../components/new-session.tsx";
import { PluginStandardComposer } from "../components/plugin-composer.tsx";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { SettingsDialogProvider } from "../components/settings/settings-dialog-provider.tsx";
import { installModalDom } from "./modal-dom.ts";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime.js";
import { SideThreadBody } from "../components/side-thread.tsx";
import { dictationEngineChoice, resolveDictationRouting, type DictationEngineId, type DictationRunConfig, type UserSettings } from "../src/core/index.ts";

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((done) => { resolve = done; });
	return { promise, resolve };
}

class Socket extends EventTarget {
	static CONNECTING = 0;
	static OPEN = 1;
	static all: Socket[] = [];
	readyState = Socket.CONNECTING;
	sent: unknown[] = [];
	constructor(readonly url: string, readonly protocols: string[]) { super(); Socket.all.push(this); }
	get language() { return new URL(this.url).searchParams.get("language"); }
	send(data: unknown) { this.sent.push(data); }
	close() { this.readyState = 3; }
	open() { this.readyState = Socket.OPEN; this.dispatchEvent(new Event("open")); }
	end(code = 1000) { this.close(); this.dispatchEvent(Object.assign(new Event("close"), { code })); }
	message(data: unknown) { this.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify(data) })); }
	ready() { this.open(); this.message({ message_type: "session_started" }); }
	committed(text: string) { this.message({ message_type: "committed_transcript", text }); }
	final(text: string) { this.message({ type: "Results", is_final: true, channel: { alternatives: [{ transcript: text }] } }); }
}

class AudioGraph {
	state = "running";
	destination = {};
	audioWorklet = { addModule: async () => {} };
	createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
}
class Worklet {
	static all: Worklet[] = [];
	port = {
		onmessage: null as ((event: { data: unknown }) => void) | null,
		postMessage: (message: { type: string }) => {
			this.processor.port.onmessage({ data: message });
			if (!this.holdMessages) this.drain();
		},
	};
	holdMessages = false;
	messages: unknown[] = [];
	processor!: { port: { onmessage: (event: { data: { type: string } }) => void }; process: (inputs: Float32Array[][]) => boolean };
	disconnected = false;
	constructor() {
		Worklet.all.push(this);
		const thisWorklet = this;
		runInNewContext(readFileSync(new URL("../public/worklets/pcm-capture.js", import.meta.url), "utf8"), {
			Int16Array,
			AudioWorkletProcessor: class { port = { postMessage: (message: unknown) => thisWorklet.messages.push(message) }; },
			registerProcessor: (_name: string, Processor: new () => Worklet["processor"]) => { this.processor = new Processor(); },
		});
	}
	samples(samples: Float32Array) { this.processor.process([[samples]]); if (!this.holdMessages) this.drain(); }
	drain() { for (const data of this.messages.splice(0)) this.port.onmessage?.({ data }); }
	connect() {}
	disconnect() { this.disconnected = true; }
	audio(buffer: ArrayBuffer | ArrayBufferView) { this.port.onmessage?.({ data: { type: "audio", buffer } }); }
	level(rms: number) { this.port.onmessage?.({ data: { type: "level", rms } }); }
}

// Execute the shipped worklet at the browser audio boundary, rather than
// assuming its posted payload is an ArrayBuffer.
function capturedPcm(): Int16Array {
	let process!: (inputs: Float32Array[][]) => boolean;
	let frame!: Int16Array;
	runInNewContext(readFileSync(new URL("../public/worklets/pcm-capture.js", import.meta.url), "utf8"), {
		AudioWorkletProcessor: class {
			port = { postMessage(message: { type: string; buffer?: Int16Array }) {
				if (message.type === "audio") frame = message.buffer!;
			} };
		},
		registerProcessor(_name: string, Processor: new () => { process: typeof process }) {
			const processor = new Processor();
			process = processor.process.bind(processor);
		},
	});
	const samples = new Float32Array(2048);
	samples.set([-1, -0.5, 0, 0.5, 1]);
	process([[samples]]);
	return frame;
}

const globals = globalThis as Record<string, unknown>;
let restore: (() => void) | undefined;
let repairPreferences: (() => Promise<void>) | undefined;
let dispose: (() => Promise<void>) | undefined;

async function fixture(language: "pl" | "en" = "pl", delayedRead?: Promise<Response>, provider: DictationEngineId = "deepgram", control?: "side" | "draft" | "plugin" | "question", withSettings = false, compact = false) {
	const dom = parseHTML("<html><body><div id='root'></div></body></html>");
	const state = {
		record: { version: 1, dictation: { language, engine: provider, elevenlabsLanguage: "auto", openaiLanguage: "multi", groqLanguage: "multi", customLanguage: "multi", customBaseUrl: "http://localhost:8000/v1", customModel: "my-model" } } as UserSettings,
		nextRead: delayedRead,
		nextTranscription: undefined as Promise<Response> | undefined,
		nextDelivery: undefined as Promise<void> | undefined,
		openaiKeyPresent: true,
		groqKeyPresent: true,
		parakeetReady: true,
		uploads: [] as { pcm: Uint8Array; config: DictationRunConfig; signal: AbortSignal }[],
		nextWrite: undefined as Promise<Response> | undefined,
		nextMic: undefined as Promise<{ getTracks: () => { stop: () => void }[] }> | undefined,
		nextToken: undefined as Promise<Response> | undefined,
		tokenRequests: 0,
		tokenFailure: 0,
		tokenUrls: [] as string[],
		readFails: false,
		reads: 0,
		active: false,
		captures: 0,
		stops: 0,
		appends: (["openai", "groq", "custom", "parakeet"].includes(provider) ? ["typed draft"] : []) as string[],
		sent: [] as string[],
		claimed: undefined as ((text: string) => void) | undefined,
	};
	Socket.all = [];
	Worklet.all = [];
	const previous = new Map<string, PropertyDescriptor | undefined>();
	for (const [key, value] of Object.entries({
		React, window: dom.window, document: dom.document, CustomEvent: dom.window.CustomEvent,
		HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node,
		ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
		requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(0), 0),
		cancelAnimationFrame: clearTimeout,
		navigator: { userAgent: "", platform: "", mediaDevices: { getUserMedia: async () => {
			state.captures++;
			if (state.nextMic) return state.nextMic;
			return { getTracks: () => [{ stop() { state.stops++; } }] };
		} } },
		WebSocket: Socket, AudioContext: AudioGraph, AudioWorkletNode: Worklet,
		IS_REACT_ACT_ENVIRONMENT: true,
		fetch: async (url: string, init?: RequestInit) => {
			if (url === "/api/stt/local") return Response.json({ model: { state: state.parakeetReady ? "ready" : "missing" } });
			if (url === "/api/keys") return Response.json({ keys: [{ id: "OPENAI_API_KEY", present: state.openaiKeyPresent }, { id: "GROQ_API_KEY", present: state.groqKeyPresent }] });
            if (url.startsWith("/api/stt/transcribe/")) {
                state.uploads.push({ pcm: init!.body as Uint8Array, config: JSON.parse(decodeURIComponent((init!.headers as Record<string, string>)["x-dictation-config"]!)), signal: init!.signal! });
                return state.nextTranscription ?? Response.json({ text: "OpenAI transcript" });
            }
            if (url.startsWith("/api/stt/token")) {
				state.tokenUrls.push(url);
				state.tokenRequests++;
				if (state.nextToken) { const response = state.nextToken; state.nextToken = undefined; return response; }
				if (state.tokenFailure) return Response.json({ message: "ElevenLabs rejected authentication: check your API key in Settings → Providers → Dictation." }, { status: state.tokenFailure });
				return Response.json({ token: provider === "deepgram" ? "test-token" : `test-token-${state.tokenRequests}` });
			}
			if (url === "/api/settings") {
				state.reads++;
				if (state.nextRead) { const response = state.nextRead; state.nextRead = undefined; return response; }
				return state.readFails ? Response.json({}, { status: 500 }) : Response.json({ settings: state.record, dictationRouting: resolveDictationRouting(state.record?.dictation) });
			}
			if (withSettings && url !== "/api/settings/dictation") return Response.json({});
			assert.equal(url, "/api/settings/dictation");
			assert.equal(init?.method, "PUT");
			if (state.nextWrite) { const response = state.nextWrite; state.nextWrite = undefined; return response; }
			const patch = JSON.parse(init.body as string);
			const merged = { ...resolveDictationRouting(state.record.dictation).preferences, ...patch };
			state.record = { ...state.record, dictation: patch.engine ? dictationEngineChoice(merged, patch.engine) : merged };
			return Response.json({ settings: state.record, dictationRouting: resolveDictationRouting(state.record?.dictation) });
		},
	})) {
		previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
		Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
	}
	const restoreModal = withSettings ? installModalDom(dom) : undefined;
	restore = () => {
		restoreModal?.();
		for (const [key, descriptor] of previous) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else delete globals[key];
		}
	};
	const { createRoot } = await import("react-dom/client");
	let latest!: Dictation;
	let setting!: ReturnType<typeof useDictationLanguage>;
	function Harness() {
		const claimed = state.claimed;
		useDictationTarget(React.useCallback((text: string) => claimed?.(text), [claimed]), !!claimed);
		latest = useDictation({ append: (text) => state.appends.push(text), destination: control === "draft" || control === "plugin" ? "explicit" : "primary" });
		const [value, setValue] = React.useState(state.appends.join(" "));
		const change = (text: string) => { state.appends = [text]; setValue(text); };
		const send = () => { state.sent.push(state.appends.join(" ")); };
		setting = useDictationLanguage();
		state.active = useDictationActive();
		if (control === "question") return <><QuestionDock toolName="quiz" toolCallId="test-question" input={{ question: "Pick one", options: [{ label: "Yes", value: "yes" }, { label: "No", value: "no" }], correctAnswer: "yes", explanation: "Yes" }}
			expanded onExpand={() => {}} onSubmit={(answer) => { state.sent.push(answer.thinking ?? ""); }} /><DictationBar dictation={latest} compact={compact} /></>;
		if (control === "draft") return <DraftShell busy={false} text={value} onChange={change} onSend={send} />;
		if (control === "plugin") return <PluginStandardComposer composer={{ value, onChange: change, onSend: send }}
			model={{ value: undefined, onChange: () => {} }} thinking={{ model: undefined, value: "off", onChange: () => {} }}
			dictation={{ onTranscript: async (text) => { change([state.appends.join(" "), text].filter(Boolean).join(" ")); if (state.nextDelivery) await state.nextDelivery; } }} onError={() => {}} />;
		if (withSettings) return <DictationBar dictation={latest} compact={compact} />;
		return control === "side" ? <SideThreadBody state={{ threadId: "test", segmentId: "test", messages: [], answering: false, streamText: "", mode: "panel", anchor: { kind: "composer" } }}
			draft={state.appends.join(" ")} readDraft={() => state.appends.join(" ")}
			dictation={{ ...latest, blocked: false, error: latest.errorFor("side:test"),
				toggle: () => latest.toggleFor({ id: "side:test", append: (text) => { state.appends.push(text); } }),
				finish: () => latest.finishFor("side:test"), dismissError: () => latest.dismissErrorFor("side:test") }} onAsk={async (text) => { state.sent.push(text); return true; }}
			onStop={() => {}} onExpand={() => {}} onFloat={() => {}} onClose={() => {}} /> : null;
	}
	let root = createRoot(document.getElementById("root")!);
	let firstMount = true;
	const mount = async () => {
		await act(async () => { root.render(<InteractionLayersProvider><PathnameContext.Provider value="/chat/new">{withSettings ? <SettingsDialogProvider><Harness /></SettingsDialogProvider> : <Harness />}</PathnameContext.Provider></InteractionLayersProvider>); });
		// Each fixture is a new server record. Explicitly invalidate a prior
		// fixture's window-lifetime cache, but do not refetch on remounts.
		if (firstMount && setting.language !== undefined) {
			await act(async () => { notifySettingsSaved("dictation"); });
		}
		firstMount = false;
	};
	repairPreferences = async () => { state.nextWrite = undefined; state.readFails = false; await act(async () => { await setting.saveEngine(provider); }); };
	dispose = async () => { await act(async () => { root.unmount(); }); };
	return {
		state,
		get dictation() { return latest; },
		get setting() { return setting; },
		mount,
		unmount: () => dispose!(),
		remount: async () => {
			await dispose!();
			root = createRoot(document.getElementById("root")!);
			await mount();
		},
	};
}

afterEach(async () => { await repairPreferences?.(); await dispose?.(); restore?.(); dispose = undefined; restore = undefined; });

test("compact microphone keeps real capture, visible failure, and explicit failure acknowledgment", async () => {
	const f = await fixture("pl", undefined, "deepgram", "question", false, true); await f.mount();
	const start = document.querySelector<HTMLButtonElement>('[aria-label="Start dictation"]')!;
	assert.equal(start.textContent, "", "compact idle control is icon-only, not a wide Dictate label");
	await act(async () => { start.click(); });
	const socket = Socket.all[0]!;
	await act(async () => { socket.open(); Worklet.all[0]!.samples(new Float32Array(2048).fill(0.1)); socket.final("Confirmed thinking"); });
	assert.ok(document.querySelector('[aria-label="Stop dictation"]'));
	await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="Stop dictation"]')!.click(); });
	await act(async () => { socket.end(1011); });
	assert.match(document.querySelector('[role="alert"]')!.textContent!, /Deepgram/);
	await assert.rejects(f.dictation.finish(), /Deepgram/);
	const dismiss = [...document.querySelectorAll("button")].find(button => button.textContent === "Dismiss error")!;
	await act(async () => { dismiss.click(); });
	await f.dictation.finish();
	assert.equal(document.querySelector('[role="alert"]'), null);
	assert.equal(document.querySelector('[data-testid="thinking-field"] [data-file-path-input]')!.textContent, "Confirmed thinking");
});

test("side recording has a fixed destination, and main finish never waits for or stops it", async () => {
	const f = await fixture(); await f.mount();
	const side: string[] = []; const other: string[] = [];
	await act(async () => { f.dictation.toggleFor({ id: "side:first", append: (text) => { side.push(text); } }); });
	const socket = Socket.all[0]!;
	await act(async () => { socket.open(); socket.final("Side words"); });
	assert.equal(f.dictation.destinationId, "side:first");
	await act(async () => { await finishDictation(); await f.dictation.finishFor("side:another"); });
	assert.equal(f.dictation.phase, "recording");
	assert.deepEqual(side, []);
	// A shortcut at another focused input stops the current run, not a second capture.
	await act(async () => { f.dictation.toggleFor({ id: "side:another", append: (text) => { other.push(text); } }); });
	assert.equal(f.dictation.phase, "stopping"); assert.equal(f.state.captures, 1);
	await act(async () => { socket.final("final tail"); socket.end(); });
	assert.deepEqual(side, ["Side words final tail"]); assert.deepEqual(other, []); assert.deepEqual(f.state.appends, []);
});

test("side finish waits for final speech and flushes once into its original saved draft", async () => {
	const f = await fixture(); await f.mount(); const side: string[] = [];
	await act(async () => { f.dictation.toggleFor({ id: "side:thread", append: (text) => { side.push(text); } }); });
	const socket = Socket.all[0]!; await act(async () => { socket.open(); socket.final("Closing"); });
	let finished = false; let done!: Promise<void>;
	await act(async () => { done = f.dictation.finishFor("side:thread").then(() => { finished = true; }); });
	assert.equal(finished, false); assert.deepEqual(side, []);
	await act(async () => { socket.final("words"); socket.end(); await done; });
	assert.equal(finished, true); assert.deepEqual(side, ["Closing words"]);
	await act(async () => { await f.dictation.finishFor("side:thread"); });
	assert.deepEqual(side, ["Closing words"]);
});

test("plain Stop during side microphone setup cannot leave a late live capture", async () => {
	const f = await fixture(); const mic = deferred<{ getTracks: () => { stop: () => void }[] }>();
	f.state.nextMic = mic.promise; await f.mount();
	await act(async () => { f.dictation.toggleFor({ id: "side:connecting", append: (text) => { f.state.appends.push(text); } }); });
	assert.equal(f.dictation.phase, "connecting");
	await act(async () => { f.dictation.stop(); });
	assert.equal(f.dictation.phase, "idle");
	await act(async () => { mic.resolve({ getTracks: () => [{ stop() { f.state.stops++; } }] }); });
	assert.equal(f.state.stops, 1); assert.equal(Socket.all.length, 0); assert.deepEqual(f.state.appends, []);
});

test("main recording retains its starting question field when later focus/claims change", async () => {
	const f = await fixture(); const first: string[] = []; const later: string[] = [];
	f.state.claimed = (text) => first.push(text); await f.mount();
	await act(async () => { f.dictation.toggle(); }); const socket = Socket.all[0]!;
	await act(async () => { socket.open(); socket.final("Main reasoning"); });
	f.state.claimed = (text) => later.push(text); await f.mount();
	await act(async () => { socket.end(); });
	assert.deepEqual(first, ["Main reasoning"]); assert.deepEqual(later, []); assert.deepEqual(f.state.appends, []);
});

test("waits for the saved language; reconnect preserves it and finals still flush exactly once", async () => {
	const read = deferred<Response>();
	const f = await fixture("pl", read.promise);
	await f.mount();
	await act(async () => { f.dictation.toggle(); });
	assert.equal(f.dictation.phase, "connecting");
	assert.equal(f.state.active, true, "the settings row locks while connecting");
	assert.equal(f.state.captures, 0);
	assert.equal(Socket.all.length, 0, "must not open a default-English socket before settings arrive");
	await act(async () => { read.resolve(Response.json({ settings: f.state.record, dictationRouting: resolveDictationRouting(f.state.record?.dictation) })); });
	const first = Socket.all[0]!;
	assert.equal(first.language, "pl");
	await act(async () => { first.open(); first.final("Cześć"); });
	assert.deepEqual(f.state.appends, []);
	// A preference refresh during capture affects the next run only.
	f.state.record.dictation = { ...f.setting.preferences, language: "multi" };
	await act(async () => { notifySettingsSaved("dictation"); });
	await act(async () => { first.end(1006); });
	const second = Socket.all[1]!;
	assert.equal(second.language, "pl");
	assert.deepEqual(second.protocols, ["bearer", "test-token"]);
	await act(async () => { second.open(); second.final("świecie"); });
	await act(async () => { f.dictation.stop(); });
	assert.equal(f.dictation.phase, "stopping");
	assert.equal(f.state.active, true, "the settings row remains locked while stopping");
	assert.equal(second.sent.at(-1), JSON.stringify({ type: "CloseStream" }));
	await act(async () => { second.end(); });
	assert.deepEqual(f.state.appends, ["Cześć świecie"]);
	assert.equal(f.dictation.phase, "idle");
	assert.equal(f.state.active, false);
	await act(async () => { f.dictation.toggle(); });
	assert.equal(Socket.all[2]!.language, "multi");
});

test("a failed save keeps the displayed language but blocks a shortcut pressed while saving", async () => {
	const f = await fixture();
	await f.mount();
	const write = deferred<Response>();
	f.state.nextWrite = write.promise;
	let saved!: Promise<boolean>;
	await act(async () => { saved = f.setting.save("multi"); });
	assert.equal(f.setting.saving, true);
	await act(async () => { f.dictation.toggle(); });
	assert.equal(f.state.captures, 0);
	await act(async () => { write.resolve(Response.json({}, { status: 500 })); await saved; });
	assert.equal(await saved, false);
	assert.equal(f.setting.language, "pl");
	assert.match(f.setting.error!, /Could not save/);
	assert.equal(Socket.all.length, 0);
	assert.equal(f.state.captures, 0);
	assert.match(f.dictation.error!, /Could not save/);
});

test("confirmed choices stay cached across navigation; failed explicit refreshes block capture", async () => {
	const f = await fixture();
	await f.mount();
	await act(async () => { assert.equal(await f.setting.save("multi"), true); });
	const reads = f.state.reads;
	f.state.readFails = true;
	await f.remount();
	assert.equal(f.setting.language, "multi");
	assert.equal(f.state.reads, reads, "navigation must not reread a confirmed preference");
	await act(async () => { notifySettingsSaved("dictation"); });
	await act(async () => { f.dictation.toggle(); });
	assert.match(f.dictation.error!, /Could not load/);
	assert.equal(f.state.captures, 0);
	assert.equal(Socket.all.length, 0);
	f.state.readFails = false;
	await act(async () => { f.dictation.toggle(); });
	assert.equal(Socket.all[0]!.language, "multi");
});

test("a shortcut waits for a language save made by the separate settings control", async () => {
	const f = await fixture();
	await f.mount();
	const write = deferred<Response>();
	f.state.nextWrite = write.promise;
	let saved!: Promise<boolean>;
	await act(async () => { saved = f.setting.save("multi"); });
	await act(async () => { f.dictation.toggle(); });
	assert.equal(f.state.captures, 0);
	f.state.record.dictation = { ...f.setting.preferences, language: "multi" };
	await act(async () => { write.resolve(Response.json({ settings: f.state.record, dictationRouting: resolveDictationRouting(f.state.record?.dictation) })); await saved; });
	assert.equal(Socket.all[0]!.language, "multi");
});

test("a saved-language refresh gates capture even when an older choice is cached", async () => {
	const f = await fixture();
	await f.mount();
	const read = deferred<Response>();
	f.state.nextRead = read.promise;
	f.state.record.dictation = { ...f.setting.preferences, language: "multi" };
	await act(async () => { notifySettingsSaved("dictation"); });
	await act(async () => { f.dictation.toggle(); });
	assert.equal(f.state.captures, 0);
	assert.equal(Socket.all.length, 0);
	await act(async () => { read.resolve(Response.json({ settings: f.state.record, dictationRouting: resolveDictationRouting(f.state.record?.dictation) })); });
	assert.equal(Socket.all[0]!.language, "multi");
});

test("a stale settings refresh cannot overwrite a newer confirmed choice", async () => {
	const f = await fixture();
	await f.mount();
	const read = deferred<Response>();
	f.state.nextRead = read.promise;
	await act(async () => { notifySettingsSaved("dictation"); });
	await act(async () => { await f.setting.save("multi"); });
	await act(async () => { read.resolve(Response.json({ settings: { version: 1, dictation: { language: "pl" } } })); });
	assert.equal(f.setting.language, "multi");
	await act(async () => { f.dictation.toggle(); });
	assert.equal(Socket.all[0]!.language, "multi");
});

test("cancel while settings load does not open a microphone or socket later", async () => {
	const read = deferred<Response>();
	const f = await fixture("pl", read.promise);
	await f.mount();
	await act(async () => { f.dictation.toggle(); });
	await act(async () => { f.dictation.cancel(); });
	await act(async () => { read.resolve(Response.json({ settings: f.state.record, dictationRouting: resolveDictationRouting(f.state.record?.dictation) })); });
	assert.equal(f.dictation.phase, "idle");
	assert.equal(f.state.captures, 0);
	assert.equal(Socket.all.length, 0);
});

test("reopening settings during a save shares its busy state and rejects a competing selection", async () => {
	const f = await fixture();
	await f.mount();
	const write = deferred<Response>();
	f.state.nextWrite = write.promise;
	let first!: Promise<boolean>;
	await act(async () => { first = f.setting.save("multi"); });
	await f.remount();
	assert.equal(f.setting.saving, true);
	assert.equal(await f.setting.save("en"), false, "a different selection cannot inherit another write's success");
	f.state.record.dictation = { ...f.setting.preferences, language: "multi" };
	await act(async () => { write.resolve(Response.json({ settings: f.state.record, dictationRouting: resolveDictationRouting(f.state.record?.dictation) })); await first; });
	assert.equal(f.setting.saving, false);
	assert.equal(f.setting.language, "multi");
});

test("a confirmed save cannot authorize capture when fresh settings GET fails", async () => {
	const f = await fixture();
	await f.mount();
	f.state.readFails = true;
	await act(async () => { assert.equal(await f.setting.save("multi"), true); });
	assert.equal(f.state.record.dictation?.language, "multi");
	await act(async () => { f.dictation.toggle(); });
	assert.equal(Socket.all.length, 0);
	assert.equal(f.state.captures, 0);
	assert.match(f.dictation.error!, /Could not load/);
});

test("unmount during a pending language read prevents orphaned capture", async () => {
	const read = deferred<Response>();
	const f = await fixture("pl", read.promise);
	await f.mount();
	await act(async () => { f.dictation.toggle(); });
	await f.unmount();
	await act(async () => { read.resolve(Response.json({ settings: f.state.record, dictationRouting: resolveDictationRouting(f.state.record?.dictation) })); });
	assert.equal(f.state.captures, 0);
	assert.equal(Socket.all.length, 0);
	assert.equal(isDictationActive(), false);
});

test("unmount during recording stops resources and discards the departing page's buffered text", async () => {
	const f = await fixture();
	await f.mount();
	await act(async () => { f.dictation.toggle(); });
	const socket = Socket.all[0]!;
	await act(async () => { socket.open(); socket.final("do not append into another page"); });
	await f.unmount();
	assert.equal(f.state.stops, 1);
	assert.equal(socket.readyState, 3);
	assert.equal(isDictationActive(), false);
	assert.deepEqual(f.state.appends, []);
	await act(async () => { socket.final("late event"); socket.end(1006); });
	assert.equal(Socket.all.length, 1);
	assert.deepEqual(f.state.appends, []);
});

test("microphone permission resolving after unmount immediately stops the late stream", async () => {
	const f = await fixture();
	await f.mount();
	const mic = deferred<{ getTracks: () => { stop: () => void }[] }>();
	f.state.nextMic = mic.promise;
	await act(async () => { f.dictation.toggle(); });
	assert.equal(f.state.captures, 1);
	await f.unmount();
	await act(async () => { mic.resolve({ getTracks: () => [{ stop() { f.state.stops++; } }] }); });
	assert.equal(f.state.stops, 1);
	assert.equal(Socket.all.length, 0);
	assert.equal(isDictationActive(), false);
});

test("audio buffers before token and handshake readiness, keeps the newest 256 frames, then streams binary PCM", async () => {
	const f = await fixture();
	const token = deferred<Response>(); f.state.nextToken = token.promise;
	await f.mount();
	await act(async () => { f.dictation.toggle(); });
	assert.equal(Socket.all.length, 0, "capture may run while the warm token is still pending");
	const worklet = Worklet.all[0]!;
	const frames = Array.from({ length: 258 }, (_, i) => new Uint16Array([i]).buffer);
	for (const frame of frames) worklet.audio(frame);
	worklet.level(0.12);
	assert.equal(f.dictation.levelRef.current, 0.12);
	await act(async () => { token.resolve(Response.json({ token: "warm-token" })); });
	const socket = Socket.all[0]!;
	assert.equal(socket.url, "wss://api.deepgram.com/v1/listen?model=nova-3&encoding=linear16&sample_rate=16000&channels=1&smart_format=true&punctuate=true&endpointing=300&language=pl");
	assert.deepEqual(socket.protocols, ["bearer", "warm-token"]);
	assert.deepEqual(socket.sent, []);
	await act(async () => { socket.open(); });
	assert.deepEqual(socket.sent, frames.slice(2));
	const live = new Int16Array([100, -100]).buffer;
	worklet.audio(live);
	assert.equal(socket.sent.at(-1), live);
});

test("reconnect mints a fresh token once and flushes audio captured during the gap", async () => {
	const f = await fixture(); await f.mount();
	await act(async () => { f.dictation.toggle(); });
	const first = Socket.all[0]!;
	await act(async () => { first.open(); first.final("before"); });
	const requests = f.state.tokenRequests;
	const token = deferred<Response>(); f.state.nextToken = token.promise;
	await act(async () => { first.end(1006); });
	assert.equal(f.state.tokenRequests, requests + 1);
	const frame = new Int16Array([7]).buffer;
	Worklet.all[0]!.audio(frame);
	await act(async () => { token.resolve(Response.json({ token: "fresh-reconnect-token" })); });
	const second = Socket.all[1]!;
	assert.equal(second.url, first.url);
	assert.deepEqual(second.protocols, ["bearer", "fresh-reconnect-token"]);
	await act(async () => { second.open(); second.final("after"); });
	assert.deepEqual(second.sent, [frame]);
	await act(async () => { second.end(1011); });
	assert.equal(Socket.all.length, 2, "only one reconnect is allowed");
	assert.equal(f.dictation.error, "Deepgram connection lost (1011)");
	assert.equal(f.dictation.phase, "idle");
	assert.deepEqual(f.state.appends, ["before after"]);
});

test("a reconnect authentication failure ends the run explicitly and retains buffered finals", async () => {
	const f = await fixture(); await f.mount();
	await act(async () => { f.dictation.toggle(); });
	const socket = Socket.all[0]!;
	await act(async () => { socket.open(); socket.final("retained words"); });
	f.state.nextToken = Promise.resolve(Response.json({ message: "revoked" }, { status: 502 }));
	await act(async () => { socket.end(1006); });
	assert.equal(f.dictation.error, "Deepgram reconnect failed");
	assert.equal(f.dictation.phase, "idle");
	assert.equal(Socket.all.length, 1);
	assert.deepEqual(f.state.appends, ["retained words"]);
});

test("stop ends capture before CloseStream, ignores non-final events, and includes final speech once", async () => {
	const f = await fixture(); await f.mount();
	await act(async () => { f.dictation.toggle(); });
	const socket = Socket.all[0]!; const worklet = Worklet.all[0]!;
	await act(async () => {
		socket.open(); socket.final("first");
		for (const data of ["not json", JSON.stringify({ type: "Metadata" }), JSON.stringify({ type: "Results", is_final: false, channel: { alternatives: [{ transcript: "interim" }] } })]) {
			socket.dispatchEvent(Object.assign(new Event("message"), { data }));
		}
	});
	let finished = false; let done!: Promise<void>;
	const send = socket.send.bind(socket);
	socket.send = (data) => {
		assert.equal(f.state.stops, 1);
		assert.equal(worklet.disconnected, true);
		send(data);
	};
	await act(async () => { done = f.dictation.finish().then(() => { finished = true; }); });
	assert.equal(socket.sent.at(-1), '{"type":"CloseStream"}');
	assert.equal(finished, false); assert.deepEqual(f.state.appends, []);
	await act(async () => { socket.final("last words"); socket.end(); await done; });
	assert.deepEqual(f.state.appends, ["first last words"]);
	await act(async () => { socket.final("late words"); socket.end(); });
	assert.deepEqual(f.state.appends, ["first last words"]);
});

test("stop retains its three-second finalization safety net when Deepgram never closes", async (t) => {
	const f = await fixture(); await f.mount();
	await act(async () => { f.dictation.toggle(); });
	const socket = Socket.all[0]!;
	await act(async () => { socket.open(); socket.final("buffered"); });
	t.mock.timers.enable({ apis: ["setTimeout"] });
	let finished = false; let done!: Promise<void>;
	await act(async () => { done = f.dictation.finish().then(() => { finished = true; }); });
	await act(async () => { t.mock.timers.tick(2999); });
	assert.equal(finished, false);
	await act(async () => { socket.final("tail"); t.mock.timers.tick(1); await done; });
	assert.equal(finished, true);
	assert.equal(socket.readyState, 3);
	assert.deepEqual(f.state.appends, ["buffered tail"]);
});

test("cancel invalidates a pending reconnect and its audio before a later recording starts", async () => {
	const f = await fixture(); await f.mount();
	await act(async () => { f.dictation.toggle(); });
	const first = Socket.all[0]!;
	await act(async () => { first.open(); first.final("discard"); });
	const token = deferred<Response>(); f.state.nextToken = token.promise;
	await act(async () => { first.end(1006); });
	const oldWorklet = Worklet.all[0]!;
	oldWorklet.audio(new Int16Array([1]).buffer);
	await act(async () => { f.dictation.cancel(); f.dictation.toggle(); });
	assert.equal(Socket.all.length, 2);
	await act(async () => { token.resolve(Response.json({ token: "obsolete-token" })); first.final("late"); });
	assert.equal(Socket.all.length, 2);
	const second = Socket.all[1]!;
	await act(async () => { second.open(); });
	oldWorklet.audio(new Int16Array([2]).buffer);
	assert.deepEqual(second.sent, []);
	await act(async () => { second.final("new run"); second.end(); });
	assert.deepEqual(f.state.appends, ["new run"]);
});

for (const provider of ["deepgram", "elevenlabs"] as const) test(`${provider} streams real worklet PCM as two-byte little-endian samples`, async () => {
	const f = await fixture("pl", undefined, provider); await f.mount();
	await act(async () => { f.dictation.toggle(); });
	const socket = Socket.all[0]!;
	Worklet.all[0]!.audio(capturedPcm());
	await act(async () => { socket.ready(); });
	Worklet.all[0]!.audio(new Int16Array([1234, 1, -1, 5678]).subarray(1, 3));
	const bytes = socket.sent.map((message) => provider === "elevenlabs"
		? Buffer.from(JSON.parse(String(message)).audio_base_64, "base64")
		: ArrayBuffer.isView(message)
			? Buffer.from(message.buffer, message.byteOffset, message.byteLength)
			: Buffer.from(message as ArrayBuffer));
	assert.equal(bytes[0]!.length, 4096);
	assert.deepEqual([...bytes[0]!.subarray(0, 10)], [0, 128, 0, 192, 0, 0, 255, 63, 255, 127]);
	assert.ok(bytes[0]!.subarray(10).every((byte) => byte === 0));
	assert.deepEqual([...bytes[1]!], [1, 0, 255, 255], "typed-array offsets exclude surrounding samples");
});

test("ElevenLabs waits for session readiness, sends PCM JSON, and waits for final committed words", async () => {
	const f = await fixture("pl", undefined, "elevenlabs"); await f.mount();
	f.state.tokenUrls = []; // Ignore the previous fixture's window-lifetime preference during mount.
	await act(async () => { f.dictation.toggle(); });
	const socket = Socket.all[0]!;
	const url = new URL(socket.url);
	assert.equal(url.origin + url.pathname, "wss://api.elevenlabs.io/v1/speech-to-text/realtime");
	assert.equal(url.searchParams.get("model_id"), "scribe_v3_live");
	assert.equal(url.searchParams.get("audio_format"), "pcm_16000");
	assert.equal(url.searchParams.get("commit_strategy"), "manual");
	assert.equal(url.searchParams.has("language_code"), false, "saved Polish is Deepgram-only");
	const frame = new Int16Array([1, -1]).buffer;
	Worklet.all[0]!.audio(frame);
	await act(async () => { socket.open(); });
	assert.equal(f.dictation.phase, "connecting"); assert.deepEqual(socket.sent, []);
	await act(async () => { socket.message({ message_type: "session_started" }); });
	assert.equal(f.dictation.phase, "recording");
	assert.deepEqual(JSON.parse(String(socket.sent[0])), { message_type: "input_audio_chunk", audio_base_64: "AQD//w==", sample_rate: 16000, commit: false });
	await act(async () => { socket.message({ message_type: "partial_transcript", text: "never append interim" }); });
	let done = false; let finish!: Promise<void>;
	await act(async () => { finish = f.dictation.finish().then(() => { done = true; }); });
	assert.equal(f.state.stops, 1);
	assert.equal(JSON.parse(String(socket.sent.at(-1))).commit, true);
	assert.equal(done, false); assert.deepEqual(f.state.appends, []);
	const sentAtStop = socket.sent.length;
	Worklet.all[0]!.audio(new Uint16Array([99]).buffer);
	assert.equal(socket.sent.length, sentAtStop, "late worklet messages after capture stops cannot extend the final commit");
	await act(async () => { socket.committed("final words"); await finish; });
	assert.equal(done, true); assert.deepEqual(f.state.appends, ["final words"]);
	assert.equal(socket.readyState, 3);
	assert.ok(f.state.tokenUrls.every((value) => value === "/api/stt/token?provider=elevenlabs"));
});

for (const frameBytes of [0, 2, 4096]) test(`ElevenLabs completes empty/short capture (${frameBytes} PCM bytes) only after its valid acknowledgment`, async () => {
	const f = await fixture("pl", undefined, "elevenlabs"); await f.mount();
	await act(async () => { f.dictation.toggle(); });
	const socket = Socket.all[0]!;
	await act(async () => { socket.ready(); });
	if (frameBytes) Worklet.all[0]!.audio(new ArrayBuffer(frameBytes));
	let done = false; let finish!: Promise<void>;
	await act(async () => { finish = f.dictation.finish().then(() => { done = true; }); });
	assert.equal(done, !frameBytes);
	if (frameBytes) await act(async () => { socket.committed(""); await finish; });
	assert.equal(done, true); assert.deepEqual(f.state.appends, []);
});

test("ElevenLabs segments at <=20 seconds, drains ordered queued audio after stop, and cannot mistake a segment ack for final completion", async () => {
	const f = await fixture("pl", undefined, "elevenlabs"); await f.mount();
	await act(async () => { f.dictation.toggle(); }); const socket = Socket.all[0]!;
	await act(async () => { socket.ready(); });
	const worklet = Worklet.all[0]!;
	worklet.audio(new ArrayBuffer(20 * 16000 * 2)); // one explicit segment, never reach the ~36s auto-commit
	worklet.audio(new Uint16Array([12]).buffer);
	worklet.audio(new Uint16Array([34]).buffer);
	assert.equal(socket.sent.length, 2, "audio then one manual commit; new audio is buffered");
	let done = false; let finish!: Promise<void>;
	await act(async () => { finish = f.dictation.finish().then(() => { done = true; }); });
	assert.equal(f.state.stops, 1);
	await act(async () => { socket.committed("first segment"); });
	assert.equal(done, false); assert.equal(f.dictation.phase, "stopping"); assert.deepEqual(f.state.appends, []);
	assert.deepEqual(socket.sent.slice(2).map((value) => JSON.parse(String(value))), [
		{ message_type: "input_audio_chunk", audio_base_64: "DAA=", sample_rate: 16000, commit: false },
		{ message_type: "input_audio_chunk", audio_base_64: "IgA=", sample_rate: 16000, commit: false },
		{ message_type: "input_audio_chunk", audio_base_64: "", sample_rate: 16000, commit: true },
	]);
	await act(async () => { socket.committed("last words"); await finish; });
	assert.equal(done, true); assert.deepEqual(f.state.appends, ["first segment last words"]);
});

test("ElevenLabs finish during token mint preserves captured PCM and waits for acknowledgment and async delivery before send", async () => {
	const f = await fixture("pl", undefined, "elevenlabs");
	const token = deferred<Response>(); f.state.nextToken = token.promise;
	await f.mount();
	const delivery = deferred<void>(); const transcript: string[] = []; const sent: string[] = [];
	await act(async () => { f.dictation.toggleFor({ id: "side:plugin", append: async (text) => {
		await delivery.promise; transcript.push(text);
	} }); });
	assert.equal(Socket.all.length, 0);
	const worklet = Worklet.all[0]!;
	worklet.audio(capturedPcm());
	let finish!: Promise<void>;
	await act(async () => { finish = f.dictation.finishFor("side:plugin").then(() => { sent.push(transcript.join(" ")); }); });
	assert.equal(f.dictation.phase, "stopping"); assert.deepEqual(sent, []);
	assert.equal(f.state.stops, 1); assert.equal(worklet.disconnected, true);
	worklet.audio(new Int16Array([99])); // callbacks queued after stop must not add audio
	await act(async () => { token.resolve(Response.json({ token: "delayed-token" })); });
	const socket = Socket.all[0]!;
	await act(async () => { socket.ready(); });
	assert.equal(f.dictation.phase, "stopping"); assert.deepEqual(sent, []);
	assert.equal(f.state.captures, 1); assert.equal(socket.sent.length, 2);
	const pcm = Buffer.from(JSON.parse(String(socket.sent[0])).audio_base_64, "base64");
	assert.equal(pcm.length, 4096);
	assert.deepEqual([...pcm.subarray(0, 10)], [0, 128, 0, 192, 0, 0, 255, 63, 255, 127]);
	assert.equal(JSON.parse(String(socket.sent[1])).commit, true);
	await act(async () => { socket.committed("final captured words"); });
	assert.deepEqual(sent, []); assert.equal(f.dictation.phase, "stopping");
	await act(async () => { delivery.resolve(); await finish; });
	assert.deepEqual(sent, ["final captured words"]); assert.equal(f.dictation.phase, "idle");
	assert.equal(f.state.captures, 1); assert.equal(f.state.stops, 1);
});

test("ElevenLabs token failure after stop rejects pending send instead of reporting captured speech complete", async () => {
	const f = await fixture("pl", undefined, "elevenlabs");
	const token = deferred<Response>(); f.state.nextToken = token.promise;
	await f.mount(); await act(async () => { f.dictation.toggle(); });
	Worklet.all[0]!.audio(capturedPcm());
	let result!: Promise<unknown>; const sent: string[] = [];
	await act(async () => { result = f.dictation.finish().then(() => { sent.push("draft"); }, (error: unknown) => error); });
	let failure: unknown;
	await act(async () => { token.resolve(Response.json({}, { status: 503 })); failure = await result; });
	assert.ok(failure instanceof Error);
	assert.equal(failure.message, "Dictation needs an ElevenLabs key");
	assert.deepEqual(sent, []); assert.deepEqual(f.state.appends, []);
	assert.equal(f.dictation.phase, "idle"); assert.equal(f.state.stops, 1);
	await assert.rejects(f.dictation.finish(), /ElevenLabs key/);
});

for (const action of ["cancel", "navigate"] as const) test(`ElevenLabs ${action} during stopped token mint discards PCM and invalidates late callbacks`, async () => {
	const f = await fixture("pl", undefined, "elevenlabs");
	const token = deferred<Response>(); f.state.nextToken = token.promise;
	await f.mount(); await act(async () => { f.dictation.toggle(); });
	const oldWorklet = Worklet.all[0]!; oldWorklet.audio(capturedPcm());
	let finish!: Promise<void>;
	await act(async () => { finish = f.dictation.finish(); });
	assert.equal(f.dictation.phase, "stopping");
	if (action === "navigate") { await f.unmount(); await f.remount(); }
	else await act(async () => { f.dictation.cancel(); });
	await finish;
	assert.equal(f.state.stops, 1);
	await act(async () => { f.dictation.toggle(); });
	const current = Socket.all[0]!;
	await act(async () => {
		token.resolve(Response.json({ token: "obsolete-token" }));
		oldWorklet.audio(capturedPcm());
		current.ready();
	});
	assert.equal(Socket.all.length, 1); assert.deepEqual(current.sent, []);
	assert.notEqual(new URL(current.url).searchParams.get("token"), "obsolete-token");
	assert.deepEqual(f.state.appends, []);
	assert.equal(f.state.captures, 2); assert.equal(f.dictation.phase, "recording");
});

for (const microphonePending of [false, true]) test(`ElevenLabs no-audio stop during token mint cancels startup (microphone pending: ${microphonePending})`, async () => {
	const f = await fixture("pl", undefined, "elevenlabs");
	const token = deferred<Response>(); f.state.nextToken = token.promise;
	const mic = deferred<{ getTracks: () => { stop: () => void }[] }>();
	if (microphonePending) f.state.nextMic = mic.promise;
	await f.mount(); await act(async () => { f.dictation.toggle(); });
	await act(async () => { f.dictation.stop(); });
	assert.equal(f.dictation.phase, "idle");
	await act(async () => {
		token.resolve(Response.json({ token: "unused-token" }));
		mic.resolve({ getTracks: () => [{ stop() { f.state.stops++; } }] });
	});
	assert.equal(Socket.all.length, 0); assert.equal(f.state.stops, 1);
	assert.equal(f.state.captures, 1); assert.deepEqual(f.state.appends, []);
});

test("ElevenLabs stop before session readiness retains queued speech and does not revert to recording", async () => {
	const f = await fixture("pl", undefined, "elevenlabs"); await f.mount();
	await act(async () => { f.dictation.toggle(); }); const socket = Socket.all[0]!;
	Worklet.all[0]!.audio(new Uint16Array([1]).buffer);
	let done = false; let finish!: Promise<void>;
	await act(async () => { finish = f.dictation.finish().then(() => { done = true; }); });
	assert.equal(done, false); assert.equal(f.state.stops, 1);
	await act(async () => { socket.ready(); });
	assert.equal(f.dictation.phase, "stopping");
	assert.equal(socket.sent.length, 2);
	await act(async () => { socket.committed("short tail"); await finish; });
	assert.deepEqual(f.state.appends, ["short tail"]);
});

for (const failure of ["timeout", "commit_throttled", "input_error", "disconnect"] as const) test(`ElevenLabs ${failure} retains only confirmed text and rejects finish/send`, async (t) => {
	const f = await fixture("pl", undefined, "elevenlabs"); await f.mount();
	await act(async () => { f.dictation.toggle(); }); const socket = Socket.all[0]!;
	await act(async () => { socket.ready(); });
	const worklet = Worklet.all[0]!;
	worklet.audio(new ArrayBuffer(640000));
	await act(async () => { socket.committed("confirmed segment"); });
	worklet.audio(new Uint16Array([9]).buffer);
	t.mock.timers.enable({ apis: ["setTimeout"] });
	let outcome!: Promise<unknown>;
	await act(async () => { outcome = f.dictation.finish().then(() => "incorrect success", (error: unknown) => error); });
	if (failure === "timeout") {
		await act(async () => { t.mock.timers.tick(9999); });
		assert.equal(f.dictation.phase, "stopping");
		await act(async () => { t.mock.timers.tick(1); });
	} else await act(async () => {
		if (failure === "disconnect") socket.end(1006);
		else socket.message({ message_type: failure, error: "private-provider-detail" });
	});
	const error = await outcome;
	assert.ok(error instanceof Error);
	assert.match(error.message, /ElevenLabs/);
	assert.doesNotMatch(error.message, /private-provider-detail/);
	assert.equal(f.dictation.phase, "idle");
	assert.deepEqual(f.state.appends, ["confirmed segment"]);
	await assert.rejects(f.dictation.finish(), /ElevenLabs/);
	await act(async () => { socket.committed("late unconfirmed words"); });
	assert.deepEqual(f.state.appends, ["confirmed segment"]);
});

test("ElevenLabs capture overflow fails explicitly rather than dropping audio during commit backpressure", async () => {
	const f = await fixture("pl", undefined, "elevenlabs"); await f.mount();
	await act(async () => { f.dictation.toggle(); }); const socket = Socket.all[0]!;
	await act(async () => { socket.ready(); });
	await act(async () => {
		const worklet = Worklet.all[0]!;
		worklet.audio(new ArrayBuffer(640000));
		for (let i = 0; i < 257; i++) worklet.audio(new Uint16Array([i]).buffer);
	});
	assert.equal(f.dictation.error, "ElevenLabs audio buffer overflow");
	assert.equal(f.dictation.phase, "idle"); assert.equal(f.state.stops, 1);
	assert.deepEqual(f.state.appends, []);
	await assert.rejects(f.dictation.finish(), /buffer overflow/);
});

test("ElevenLabs reconnect and successive runs consume fresh isolated tokens and retain their starting provider", async () => {
	const f = await fixture("pl", undefined, "elevenlabs"); await f.mount();
	await act(async () => { f.dictation.toggle(); }); const first = Socket.all[0]!;
	await act(async () => { first.ready(); });
	const frame = new Uint16Array([1, 2]).buffer;
	Worklet.all[0]!.audio(frame);
	f.state.record.dictation = { provider: "deepgram", language: "en" };
	await act(async () => { notifySettingsSaved("dictation"); first.end(1006); });
	const next = Socket.all[1]!;
	assert.equal(new URL(next.url).host, "api.elevenlabs.io");
	assert.notEqual(new URL(next.url).searchParams.get("token"), new URL(first.url).searchParams.get("token"));
	await act(async () => { next.ready(); });
	assert.deepEqual(next.sent, first.sent, "uncommitted PCM replays before audio captured in the gap");
	let finish!: Promise<void>;
	await act(async () => { finish = f.dictation.finish(); });
	await act(async () => { next.committed("reconnected words"); await finish; });
	assert.deepEqual(f.state.appends, ["reconnected words"]);
	f.state.record.dictation = { provider: "elevenlabs", language: "pl" };
	await act(async () => { notifySettingsSaved("dictation"); f.dictation.toggle(); });
	const later = Socket.all[2]!;
	assert.notEqual(new URL(later.url).searchParams.get("token"), new URL(next.url).searchParams.get("token"));
	await act(async () => { f.dictation.cancel(); });
});

for (const phase of ["connecting", "recording", "stopping"] as const) test(`ElevenLabs cancel during ${phase} discards and invalidates old callbacks`, async () => {
	const f = await fixture("pl", undefined, "elevenlabs"); await f.mount();
	await act(async () => { f.dictation.toggle(); }); const socket = Socket.all[0]!;
	if (phase !== "connecting") {
		await act(async () => { socket.ready(); });
		Worklet.all[0]!.audio(new ArrayBuffer(640000));
		await act(async () => { socket.committed("discard confirmed words"); });
		Worklet.all[0]!.audio(new Uint16Array([3]).buffer);
	}
	if (phase === "stopping") await act(async () => { f.dictation.stop(); });
	await act(async () => { f.dictation.cancel(); socket.committed("late tail"); socket.end(1006); });
	assert.deepEqual(f.state.appends, []); assert.equal(f.state.active, false);
	assert.equal(Socket.all.length, 1); assert.equal(f.dictation.phase, "idle");
});

for (const status of [503, 502]) test(`ElevenLabs token ${status} identifies the selected provider and never falls back`, async () => {
	const f = await fixture("pl", undefined, "elevenlabs"); await f.mount();
	f.state.tokenUrls = [];
	f.state.tokenFailure = status;
	// Consume the previously warmed token in a canceled recording, then force
	// the selected provider's next warm mint to fail.
	await act(async () => { f.dictation.toggle(); });
	await act(async () => { f.dictation.cancel(); });
	const socketsBefore = Socket.all.length;
	await act(async () => { f.dictation.toggle(); });
	assert.equal(Socket.all.length, socketsBefore);
	assert.equal(f.dictation.phase, "idle");
	assert.match(f.dictation.error!, /ElevenLabs/);
	if (status === 503) assert.equal(f.dictation.error, "Dictation needs an ElevenLabs key");
	assert.ok(f.state.tokenUrls.every((url) => url === "/api/stt/token?provider=elevenlabs"));
});

test("ElevenLabs late microphone acquisition after navigation stops tracks without opening a connection", async () => {
	const f = await fixture("pl", undefined, "elevenlabs"); await f.mount();
	const microphone = deferred<{ getTracks: () => { stop: () => void }[] }>();
	f.state.nextMic = microphone.promise;
	await act(async () => { f.dictation.toggle(); });
	await f.unmount();
	await act(async () => { microphone.resolve({ getTracks: () => [{ stop() { f.state.stops++; } }] }); });
	assert.equal(f.state.stops, 1); assert.equal(Socket.all.length, 0); assert.deepEqual(f.state.appends, []);
});

for (const status of [401, 403, 503]) test(`ElevenLabs reconnect token ${status} preserves actionable credential recovery without fallback`, async () => {
	const f = await fixture("pl", undefined, "elevenlabs"); await f.mount();
	await act(async () => { f.dictation.toggle(); }); const socket = Socket.all[0]!;
	await act(async () => { socket.ready(); Worklet.all[0]!.samples(new Float32Array([0])); });
	f.state.tokenUrls = [];
	const message = status === 503 ? "No ELEVENLABS_API_KEY — add it in Settings → Providers → Dictation."
		: `ElevenLabs rejected authentication (${status}): check your ElevenLabs API key in Settings → Providers → Dictation and replace it if invalid or revoked.`;
	// The real token route maps upstream 401/403 to 502, but uses 503 for a missing key.
	f.state.nextToken = Promise.resolve(Response.json({ message }, { status: status === 503 ? 503 : 502 }));
	await act(async () => { socket.end(1006); });
	assert.equal(f.dictation.error, status === 503 ? "Dictation needs an ElevenLabs key" : message);
	assert.equal(f.dictation.phase, "idle"); assert.equal(f.state.stops, 1);
	assert.equal(Socket.all.length, 1);
	assert.ok(f.state.tokenUrls.every((url) => url === "/api/stt/token?provider=elevenlabs"));
	await assert.rejects(f.dictation.finish(), /ElevenLabs/);
});

for (const message of [
	"private upstream credential detail",
	"ElevenLabs rejected authentication (401): check your ElevenLabs API key in Settings → Providers → Dictation and replace it if invalid or revoked. private upstream detail",
]) test(`ElevenLabs reconnect sanitizes unrecognized token errors: ${message.slice(0, 35)}`, async () => {
	const f = await fixture("pl", undefined, "elevenlabs"); await f.mount();
	await act(async () => { f.dictation.toggle(); }); const socket = Socket.all[0]!;
	await act(async () => { socket.ready(); Worklet.all[0]!.samples(new Float32Array([0])); });
	f.state.nextToken = Promise.resolve(Response.json({ message }, { status: 502 }));
	await act(async () => { socket.end(1006); });
	assert.equal(f.dictation.error, "ElevenLabs reconnect failed");
	assert.equal(f.dictation.phase, "idle"); assert.equal(Socket.all.length, 1);
	await assert.rejects(f.dictation.finish(), /^Error: ElevenLabs reconnect failed$/);
});

test("ElevenLabs reconnect failure and second disconnect are explicit without fallback", async () => {
	const f = await fixture("pl", undefined, "elevenlabs"); await f.mount();
	await act(async () => { f.dictation.toggle(); }); const first = Socket.all[0]!;
	await act(async () => { first.ready(); });
	f.state.nextToken = Promise.resolve(Response.json({}, { status: 502 }));
	await act(async () => { first.end(1006); });
	assert.equal(f.dictation.error, "ElevenLabs reconnect failed"); assert.equal(f.dictation.phase, "idle");
	await act(async () => { f.dictation.toggle(); }); const next = Socket.all[1]!;
	await act(async () => { next.ready(); next.end(1006); });
	const retry = Socket.all[2]!;
	await act(async () => { retry.ready(); retry.end(1011); });
	assert.equal(f.dictation.error, "ElevenLabs connection lost"); assert.equal(Socket.all.length, 3);
	assert.ok(Socket.all.every((socket) => new URL(socket.url).host === "api.elevenlabs.io"));
});

test("ElevenLabs synchronous connection failure stops capture and reports the provider without private details", async () => {
	const f = await fixture("pl", undefined, "elevenlabs"); await f.mount();
	globalThis.WebSocket = new Proxy(Socket, { construct() { throw new Error("private connection detail"); } }) as unknown as typeof WebSocket;
	await act(async () => { f.dictation.toggle(); });
	assert.equal(f.dictation.phase, "idle");
	assert.equal(f.state.stops, 1);
	assert.equal(f.dictation.error, "ElevenLabs connection failed");
});


for (const language of ["auto", "multi", "zho"] as const) test(`ElevenLabs ${language} uses its own configuration and retains it on reconnect`, async () => {
	const f = await fixture("pl", undefined, "elevenlabs");
	f.state.record.dictation!.elevenlabsLanguage = language;
	await f.mount();
	await act(async () => { f.dictation.toggle(); });
	const first = Socket.all[0]!;
	const expected = { model_id: "scribe_v3_live", audio_format: "pcm_16000", commit_strategy: "manual",
		...(language === "auto" ? {} : language === "multi" ? { multilang_mode: "true" } : { language_code: "zho" }) };
	const configuration = (socket: Socket) => {
		const params = new URL(socket.url).searchParams;
		params.delete("token");
		return Object.fromEntries(params);
	};
	assert.deepEqual(configuration(first), expected, "Deepgram Polish must never reach ElevenLabs");
	await act(async () => { first.ready(); });
	f.state.record.dictation = { provider: "deepgram", language: "en", elevenlabsLanguage: "eng" };
	await act(async () => { notifySettingsSaved("dictation"); first.end(1006); });
	assert.deepEqual(configuration(Socket.all[1]!), expected);
	await act(async () => { f.dictation.cancel(); });
});

for (const succeeds of [true, false]) test(`ElevenLabs recording waits for pending language settings (save succeeds: ${succeeds})`, async () => {
	const f = await fixture("pl", undefined, "elevenlabs"); await f.mount();
	const write = deferred<Response>(); f.state.nextWrite = write.promise;
	let saved!: Promise<boolean>;
	await act(async () => { saved = f.setting.saveElevenLabsLanguage("multi"); f.dictation.toggle(); });
	assert.equal(f.state.active, true);
	assert.equal(f.dictation.phase, "connecting");
	assert.equal(f.state.captures, 0);
	assert.equal(Socket.all.length, 0);
	f.state.record.dictation!.elevenlabsLanguage = "multi";
	await act(async () => { write.resolve(succeeds ? Response.json({ settings: f.state.record, dictationRouting: resolveDictationRouting(f.state.record?.dictation) }) : Response.json({}, { status: 500 })); await saved; });
	assert.equal(await saved, succeeds);
	if (!succeeds) { assert.equal(f.state.captures, 0); assert.equal(Socket.all.length, 0); assert.match(f.dictation.error!, /Could not save/); return; }
	const socket = Socket.all[0]!;
	assert.equal(new URL(socket.url).searchParams.get("multilang_mode"), "true");
	assert.equal(new URL(socket.url).searchParams.has("language_code"), false);
	await act(async () => { socket.ready(); });
	assert.equal(f.state.active, true);
	assert.equal(f.dictation.phase, "recording");
	Worklet.all[0]!.audio(new Int16Array([1]).buffer);
	let finish!: Promise<void>;
	await act(async () => { finish = f.dictation.finish(); });
	assert.equal(f.state.active, true);
	assert.equal(f.dictation.phase, "stopping");
	await act(async () => { socket.committed("confirmed words"); await finish; });
	assert.equal(f.state.active, false);
	assert.deepEqual(f.state.appends, ["confirmed words"]);
});

test("side Send cannot submit confirmed-only text after idle finalization failure", async () => {
	const f = await fixture("pl", undefined, "elevenlabs", "side"); await f.mount();
	await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="side-dictation-toggle"]')!.click(); });
	const socket = Socket.all[0]!;
	await act(async () => { socket.ready(); Worklet.all.at(-1)!.audio(new ArrayBuffer(640000)); socket.committed("confirmed words"); Worklet.all.at(-1)!.audio(new ArrayBuffer(2)); f.dictation.stop(); socket.message({ message_type: "commit_throttled" }); });
	assert.equal(f.dictation.phase, "idle");
	await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="Send side question"]')!.click(); });
	assert.deepEqual(f.state.sent, []);
});

test("cancelled retry does not acknowledge a failed recording, but successful re-recording does", async () => {
	const f = await fixture("pl", undefined, "elevenlabs"); await f.mount();
	await act(async () => { f.dictation.toggle(); });
	await act(async () => { Socket.all.at(-1)!.ready(); Worklet.all.at(-1)!.audio(new ArrayBuffer(2)); f.dictation.stop(); Socket.all.at(-1)!.message({ message_type: "commit_throttled" }); });
	await assert.rejects(f.dictation.finish(), /ElevenLabs/);
	await act(async () => { f.dictation.toggle(); f.dictation.cancel(); });
	await assert.rejects(f.dictation.finish(), /ElevenLabs/);
	await act(async () => { f.dictation.toggle(); });
	await act(async () => { Socket.all.at(-1)!.ready(); Worklet.all.at(-1)!.audio(new ArrayBuffer(2)); f.dictation.stop(); Socket.all.at(-1)!.committed("new completed recording"); });
	await f.dictation.finish();
	assert.deepEqual(f.state.appends, ["new completed recording"]);
});

for (const control of ["draft", "plugin"] as const) test(`${control} actual Send blocks idle failed finalization and explicit Dismiss error retains and sends confirmed text`, async () => {
	const f = await fixture("pl", undefined, "elevenlabs", control); await f.mount();
	const toggle = () => document.querySelector<HTMLButtonElement>('[data-testid="dictation-toggle"]')!;
	await act(async () => { toggle().click(); });
	const socket = Socket.all.at(-1)!;
	await act(async () => { socket.ready(); Worklet.all.at(-1)!.audio(new ArrayBuffer(640000)); socket.committed("confirmed words"); Worklet.all.at(-1)!.audio(new ArrayBuffer(2)); toggle().click(); socket.message({ message_type: "commit_throttled" }); });
	await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="Send"]')!.closest("form")!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); });
	assert.deepEqual(f.state.sent, []);
	const dismiss = [...document.querySelectorAll("button")].find(button => button.textContent === "Dismiss error");
	assert.ok(dismiss);
	await act(async () => { dismiss.click(); });
	assert.deepEqual(f.state.appends, ["confirmed words"]);
	await act(async () => { document.querySelector<HTMLButtonElement>('[aria-label="Send"]')!.closest("form")!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); });
	assert.deepEqual(f.state.sent, ["confirmed words"]);
});

for (const control of ["side", "draft", "plugin", "question"] as const) test(`${control} actual submission waits for timeout, blocks idle sends, and recovers only on explicit dismissal`, async (t) => {
	const f = await fixture("pl", undefined, "elevenlabs", control); await f.mount();
	if (control === "question") await act(async () => { document.querySelector<HTMLButtonElement>('[role="radio"]')!.click(); });
	const toggle = () => document.querySelector<HTMLButtonElement>(control === "side" ? '[data-testid="side-dictation-toggle"]' : '[data-testid="dictation-toggle"]')!;
	const submit = async () => { await act(async () => {
		const button = document.querySelector<HTMLButtonElement>(control === "side" ? '[aria-label="Send side question"]' : control === "question" ? '[data-testid="question-dock"] button[type="submit"]' : '[aria-label="Send"]');
		assert.ok(button);
		if (button.type === "submit") button.closest("form")!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); else button.click();
	}); };
	await act(async () => { toggle().click(); });
	const socket = Socket.all.at(-1)!;
	await act(async () => { socket.ready(); Worklet.all.at(-1)!.audio(new ArrayBuffer(640000)); socket.committed("confirmed words"); Worklet.all.at(-1)!.audio(new ArrayBuffer(2)); });
	t.mock.timers.enable({ apis: ["setTimeout"] });
	await submit();
	assert.deepEqual(f.state.sent, [], "pending finalization does not send");
	await act(async () => { t.mock.timers.tick(10000); });
	await submit();
	assert.deepEqual(f.state.sent, [], "idle failure still blocks");
	const dismiss = [...document.querySelectorAll("button")].find(button => button.textContent === "Dismiss error"); assert.ok(dismiss);
	await act(async () => { dismiss.click(); });
	if (control === "question") assert.equal(document.querySelector('[data-testid="thinking-field"] [role="textbox"]')!.textContent, "confirmed words");
	else assert.deepEqual(f.state.appends, ["confirmed words"]);
	await submit();
	assert.deepEqual(f.state.sent, ["confirmed words"]);
});

test("failed destinations remain independently blocked and discoverable across other recordings", async () => {
	const f = await fixture("pl", undefined, "elevenlabs"); await f.mount();
	await act(async () => { f.dictation.toggleFor({ id: "side:failed", append: (text) => { f.state.appends.push(text); } }); });
	await act(async () => { Socket.all.at(-1)!.ready(); Worklet.all.at(-1)!.audio(new ArrayBuffer(2)); f.dictation.stop(); Socket.all.at(-1)!.message({ message_type: "commit_throttled" }); });
	await f.dictation.finish();
	await act(async () => { f.dictation.toggle(); });
	await act(async () => { Socket.all.at(-1)!.ready(); f.dictation.stop(); });
	await f.dictation.finish();
	await assert.rejects(f.dictation.finishFor("side:failed"), /ElevenLabs/);
	assert.match(f.dictation.errorFor("side:failed")!, /ElevenLabs/);
	await act(async () => { f.dictation.dismissErrorFor("side:failed"); });
	await f.dictation.finishFor("side:failed");
});

test("failed startup and cancellation of a pending retry cannot release a prior failure", async () => {
	const f = await fixture("pl", undefined, "elevenlabs"); await f.mount();
	await act(async () => { f.dictation.toggle(); });
	await act(async () => { Socket.all.at(-1)!.ready(); Worklet.all.at(-1)!.audio(new ArrayBuffer(2)); f.dictation.stop(); Socket.all.at(-1)!.message({ message_type: "commit_throttled" }); });
	await act(async () => { f.state.readFails = true; notifySettingsSaved("dictation"); });
	await act(async () => { f.dictation.toggle(); });
	await assert.rejects(f.dictation.finish(), /ElevenLabs/);
	await act(async () => { f.state.readFails = false; notifySettingsSaved("dictation"); f.dictation.toggle(); });
	let pending!: Promise<unknown>;
	await act(async () => { pending = f.dictation.finish().then(() => "incorrect send", (error: unknown) => error); f.dictation.cancel(); });
	assert.match(String(await pending), /ElevenLabs/);
	await act(async () => { f.dictation.clearError(); });
	await assert.rejects(f.dictation.finish(), /ElevenLabs/);
});

for (const control of ["side", "draft", "plugin"] as const) test(`${control} actual Send stays blocked through cancelled and failed retries, then accepts a successful new recording`, async () => {
	const f = await fixture("pl", undefined, "elevenlabs", control); await f.mount();
	const toggle = () => document.querySelector<HTMLButtonElement>(control === "side" ? '[data-testid="side-dictation-toggle"]' : '[data-testid="dictation-toggle"]')!;
	const submit = async () => { await act(async () => {
		const button = document.querySelector<HTMLButtonElement>(control === "side" ? '[aria-label="Send side question"]' : '[aria-label="Send"]')!;
		if (button.type === "submit") button.closest("form")!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); else button.click();
	}); };
	await act(async () => { toggle().click(); });
	await act(async () => { const socket = Socket.all.at(-1)!; socket.ready(); Worklet.all.at(-1)!.audio(new ArrayBuffer(640000)); socket.committed("confirmed words"); Worklet.all.at(-1)!.audio(new ArrayBuffer(2)); toggle().click(); socket.message({ message_type: "commit_throttled" }); });
	await act(async () => { toggle().click(); window.dispatchEvent(new CustomEvent("lh:kbd-cancel-dictation")); });
	await submit();
	assert.deepEqual(f.state.sent, [], "cancelled retry cannot acknowledge");
	await act(async () => { f.state.nextMic = Promise.reject(new Error("Microphone unavailable")); toggle().click(); });
	f.state.nextMic = undefined;
	await submit();
	assert.deepEqual(f.state.sent, [], "failed startup cannot acknowledge");
	await act(async () => { toggle().click(); });
	await act(async () => { Socket.all.at(-1)!.ready(); Worklet.all.at(-1)!.audio(new ArrayBuffer(2)); toggle().click(); Socket.all.at(-1)!.committed("completed retry"); });
	await submit();
	assert.deepEqual(f.state.sent, ["confirmed words completed retry"]);
});


for (const provider of ["deepgram", "elevenlabs"] as const) test(`${provider} stop drains already-posted PCM and the shipped worklet short tail before finalization`, async () => {
	const f = await fixture("pl", undefined, provider); await f.mount();
	await act(async () => { f.dictation.toggle(); });
	await act(async () => { Socket.all[0]!.ready(); });
	const socket = Socket.all[0]!; const worklet = Worklet.all[0]!;
	worklet.holdMessages = true;
	worklet.samples(new Float32Array(2048).fill(0.5));
	worklet.samples(new Float32Array([-1, 0, 1]));
	let done!: Promise<void>;
	await act(async () => { done = f.dictation.finish(); });
	assert.deepEqual(socket.sent, [], "provider finalization waits for the capture acknowledgment");
	assert.equal(worklet.disconnected, false);
	await act(async () => { worklet.drain(); });
	const pcm = socket.sent.slice(0, -1).map(message => provider === "elevenlabs"
		? Buffer.from(JSON.parse(String(message)).audio_base_64, "base64")
		: Buffer.from(message as ArrayBuffer));
	assert.equal(pcm[0]!.length, 4096);
	assert.deepEqual([...pcm[0]!.subarray(0, 4)], [255, 63, 255, 63]);
	assert.deepEqual([...pcm[1]!], [0, 128, 0, 0, 255, 127]);
	assert.equal(worklet.disconnected, true);
	await act(async () => { if (provider === "elevenlabs") socket.committed("tail retained"); else { socket.final("tail retained"); socket.end(); } await done; });
	assert.deepEqual(f.state.appends, ["tail retained"]);
});

for (const control of ["side", "draft", "plugin", "question"] as const) test(`Deepgram ${control} actual submission rejects terminal failure and retains confirmed words until dismissal`, async () => {
	const f = await fixture("pl", undefined, "deepgram", control); await f.mount();
	if (control === "question") await act(async () => { document.querySelector<HTMLButtonElement>('[role="radio"]')!.click(); });
	const submit = async () => { await act(async () => {
		const button = document.querySelector<HTMLButtonElement>(control === "side" ? '[aria-label="Send side question"]' : control === "question" ? '[data-testid="question-dock"] button[type="submit"]' : '[aria-label="Send"]')!;
		if (button.type === "submit") button.closest("form")!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); else button.click();
	}); };
	await act(async () => { document.querySelector<HTMLButtonElement>(control === "side" ? '[data-testid="side-dictation-toggle"]' : '[data-testid="dictation-toggle"]')!.click(); });
	const socket = Socket.all[0]!;
	await act(async () => { socket.ready(); Worklet.all.at(-1)!.samples(new Float32Array([-1, 1])); socket.final("confirmed words"); });
	await submit();
	await act(async () => { socket.end(1011); });
	assert.equal(f.dictation.phase, "idle");
	assert.deepEqual(f.state.sent, [], "pending Send rejects");
	await submit(); assert.deepEqual(f.state.sent, [], "idle Send remains blocked");
	const dismiss = [...document.querySelectorAll("button")].find(button => button.textContent === "Dismiss error"); assert.ok(dismiss);
	await act(async () => { dismiss.click(); });
	await submit(); assert.deepEqual(f.state.sent, ["confirmed words"]);
});

for (const startup of ["token", "session"] as const) test(`ElevenLabs stopped ${startup} startup fails explicitly after its separate 10-second readiness deadline`, async (t) => {
	const f = await fixture("pl", undefined, "elevenlabs");
	const token = deferred<Response>(); if (startup === "token") f.state.nextToken = token.promise;
	await f.mount(); await act(async () => { f.dictation.toggle(); });
	const worklet = Worklet.all[0]!;
	worklet.samples(new Float32Array([-1, 1])); // partial capture must be retained before token/readiness
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const outcomes: unknown[] = [];
	await act(async () => { void f.dictation.finish().then(() => { outcomes.push("incorrect success"); }, error => { outcomes.push(error); }); });
	await act(async () => { t.mock.timers.tick(9999); });
	assert.equal(outcomes.length, 0);
	await act(async () => { t.mock.timers.tick(1); });
	const outcome = outcomes[0];
	assert.ok(outcome instanceof Error);
	assert.equal(outcome.message, "ElevenLabs connection timed out");
	await assert.rejects(f.dictation.finish(), /ElevenLabs connection timed out/);
	assert.deepEqual(f.state.appends, []); assert.equal(f.state.stops, 1);
	const sockets = Socket.all.length;
	await act(async () => { token.resolve(Response.json({ token: "obsolete-token" })); Socket.all[0]?.ready(); worklet.drain(); });
	assert.equal(Socket.all.length, sockets); assert.deepEqual(f.state.appends, []);
});

for (const provider of ["deepgram", "elevenlabs"] as const) test(`${provider} missing worklet flush acknowledgment rejects finish with confirmed text retained`, async (t) => {
	const f = await fixture("pl", undefined, provider); await f.mount();
	await act(async () => { f.dictation.toggle(); }); const socket = Socket.all[0]!;
	await act(async () => { socket.ready(); });
	const worklet = Worklet.all[0]!;
	if (provider === "elevenlabs") await act(async () => { worklet.audio(new ArrayBuffer(640000)); socket.committed("confirmed words"); });
	else { worklet.samples(new Float32Array(2048)); socket.final("confirmed words"); }
	worklet.holdMessages = true;
	worklet.samples(new Float32Array([-1, 1]));
	t.mock.timers.enable({ apis: ["setTimeout"] });
	let result!: Promise<unknown>;
	await act(async () => { result = f.dictation.finish().then(() => "incorrect success", error => error); });
	await act(async () => { t.mock.timers.tick(999); });
	assert.equal(worklet.disconnected, false);
	await act(async () => { t.mock.timers.tick(1); if (provider === "deepgram") socket.end(); });
	const error = await result;
	assert.ok(error instanceof Error); assert.equal(error.message, "Could not finish audio capture");
	assert.deepEqual(f.state.appends, ["confirmed words"]);
	await assert.rejects(f.dictation.finish(), /Could not finish audio capture/);
	const sent = socket.sent.length;
	await act(async () => { worklet.drain(); });
	assert.equal(socket.sent.length, sent, "timed-out tail and ack cannot extend the retired recording");
});

for (const provider of ["deepgram", "elevenlabs"] as const) test(`${provider} cancellation during worklet flush discards queued and partial audio and clears the ack timer`, async (t) => {
	const f = await fixture("pl", undefined, provider); await f.mount();
	await act(async () => { f.dictation.toggle(); }); const old = Socket.all[0]!;
	await act(async () => { old.ready(); });
	const worklet = Worklet.all[0]!;
	worklet.holdMessages = true;
	worklet.samples(new Float32Array(2048).fill(0.5)); worklet.samples(new Float32Array([-1, 1]));
	t.mock.timers.enable({ apis: ["setTimeout"] });
	let done!: Promise<void>;
	await act(async () => { done = f.dictation.finish(); f.dictation.cancel(); await done; });
	await act(async () => { f.dictation.toggle(); }); const next = Socket.all[1]!;
	await act(async () => { next.ready(); worklet.drain(); t.mock.timers.tick(10000); });
	assert.equal(f.dictation.phase, "recording"); assert.deepEqual(next.sent, []); assert.deepEqual(old.sent, []);
	assert.deepEqual(f.state.appends, []); assert.equal(f.state.captures, 2); assert.equal(f.state.stops, 1);
});

for (const startup of ["token", "connection"] as const) test(`Deepgram stop during delayed ${startup} retains full and partial shipped PCM before CloseStream`, async () => {
	const f = await fixture(); const token = deferred<Response>(); if (startup === "token") f.state.nextToken = token.promise;
	await f.mount(); await act(async () => { f.dictation.toggle(); });
	const worklet = Worklet.all[0]!;
	worklet.samples(new Float32Array(2048).fill(0.5)); worklet.samples(new Float32Array([-1, 1]));
	let done!: Promise<void>;
	await act(async () => { done = f.dictation.finish(); });
	assert.equal(f.dictation.phase, "stopping"); assert.deepEqual(f.state.appends, []);
	if (startup === "token") await act(async () => { token.resolve(Response.json({ token: "delayed-token" })); });
	const socket = Socket.all[0]!;
	await act(async () => { socket.open(); });
	assert.equal(f.dictation.phase, "stopping");
	assert.equal((socket.sent[0] as ArrayBuffer).byteLength, 4096);
	assert.deepEqual([...new Uint8Array(socket.sent[1] as ArrayBuffer)], [0, 128, 255, 127]);
	assert.equal(socket.sent[2], '{"type":"CloseStream"}');
	await act(async () => { socket.final("startup words"); socket.end(); await done; });
	assert.deepEqual(f.state.appends, ["startup words"]); assert.equal(f.state.stops, 1);
});

test("ElevenLabs stopped-startup deadline begins at Stop, not after the worklet flush wait", async (t) => {
	const f = await fixture("pl", undefined, "elevenlabs"); const token = deferred<Response>(); f.state.nextToken = token.promise;
	await f.mount(); await act(async () => { f.dictation.toggle(); });
	const worklet = Worklet.all[0]!; worklet.holdMessages = true; worklet.samples(new Float32Array([-1, 1]));
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const outcomes: unknown[] = [];
	await act(async () => { void f.dictation.finish().then(() => outcomes.push("incorrect success"), error => outcomes.push(error)); });
	await act(async () => { t.mock.timers.tick(900); worklet.drain(); });
	await act(async () => { t.mock.timers.tick(9099); });
	assert.equal(outcomes.length, 0);
	await act(async () => { t.mock.timers.tick(1); });
	assert.match(String(outcomes[0]), /ElevenLabs connection timed out/);
});

test("ElevenLabs readiness just before its deadline starts a fresh, independent commit acknowledgment deadline", async (t) => {
	const f = await fixture("pl", undefined, "elevenlabs"); await f.mount();
	await act(async () => { f.dictation.toggle(); }); const socket = Socket.all[0]!;
	Worklet.all[0]!.samples(new Float32Array([-1, 1]));
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const outcomes: unknown[] = [];
	await act(async () => { void f.dictation.finish().then(() => outcomes.push("finished"), error => outcomes.push(error)); });
	await act(async () => { t.mock.timers.tick(9999); socket.ready(); });
	assert.equal(JSON.parse(String(socket.sent.at(-1))).commit, true);
	await act(async () => { t.mock.timers.tick(9999); });
	assert.equal(outcomes.length, 0);
	await act(async () => { socket.committed(""); });
	assert.deepEqual(outcomes, ["finished"]); assert.deepEqual(f.state.appends, []);
});


for (const provider of ["deepgram", "elevenlabs"] as const) for (const processedSilence of [false, true]) test(`${provider} token failure latches only after actual sample processing (silence processed: ${processedSilence})`, async () => {
	const f = await fixture("pl", undefined, provider);
	await f.mount();
	// Confirm this fixture's provider before warming the deferred token; the
	// previous fixture's window-cached provider can otherwise consume it.
	const token = deferred<Response>(); f.state.nextToken = token.promise;
	await f.remount(); await act(async () => { f.dictation.toggle(); });
	assert.equal(Worklet.all.length, 1, "graph construction alone is not captured audio");
	if (processedSilence) Worklet.all[0]!.samples(new Float32Array([0]));
	await act(async () => { token.resolve(Response.json({}, { status: 503 })); });
	assert.equal(f.dictation.phase, "idle"); assert.match(f.dictation.error!, /key/);
	if (processedSilence) await assert.rejects(f.dictation.finish(), /key/);
	else await f.dictation.finish();
	assert.deepEqual(f.state.appends, []); assert.equal(f.state.stops, 1);
});

for (const engine of ["openai", "groq", "custom", "parakeet"] as const) {
for (const control of ["side", "draft", "plugin", "question"] as const) test(`${engine} ${control} actual Send waits for batch completion, blocks active and idle failures, and Dismiss retains the draft`, async () => {
 const f = await fixture("pl", undefined, engine, control); await f.mount();
 if (control === "question") await act(async () => { document.querySelector<HTMLButtonElement>('[role="radio"]')!.click(); });
 const toggle = () => document.querySelector<HTMLButtonElement>(control === "side" ? '[data-testid="side-dictation-toggle"]' : '[data-testid="dictation-toggle"]')!;
 const submit = async () => { await act(async () => { const button = document.querySelector<HTMLButtonElement>(control === "side" ? '[aria-label="Send side question"]' : control === "question" ? '[data-testid="question-dock"] button[type="submit"]' : '[aria-label="Send"]')!; assert.ok(button); if (button.type === "submit") button.closest("form")!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); else button.click(); }); };
 await act(async () => { toggle().click(); });
 assert.equal(Socket.all.length, 0); assert.equal(f.state.captures, 1);
 const response = deferred<Response>(); f.state.nextTranscription = response.promise;
 Worklet.all.at(-1)!.samples(new Float32Array([-1, 0, 1]));
 await submit(); assert.deepEqual(f.state.sent, []);
 assert.deepEqual([...f.state.uploads[0]!.pcm], [0, 128, 0, 0, 255, 127]);
 assert.equal(f.state.uploads[0]!.config.engine, engine);
 await act(async () => { response.resolve(Response.json({ message: `${engine} transcription failed (502).` }, { status: 502 })); });
 await submit(); assert.deepEqual(f.state.sent, []);
 const dismiss = [...document.querySelectorAll("button")].find(button => button.textContent === "Dismiss error"); assert.ok(dismiss);
 await act(async () => { dismiss.click(); }); await submit(); assert.equal(f.state.sent.length, 1);
});

test(`${engine} success uploads exact PCM with fixed config, waits through async transcript delivery, and appends once`, async () => {
 const f = await fixture("pl", undefined, engine); await f.mount();
 const delivered = deferred<void>(); const appended: string[] = [];
 await act(async () => { f.dictation.toggleFor({ id: "plugin:async", append: async text => { appended.push(text); await delivered.promise; } }); });
 Worklet.all[0]!.audio(new Int16Array([99, -1, 0, 32767, 99]).subarray(1, 4));
 const response = deferred<Response>(); f.state.nextTranscription = response.promise;
 f.state.record.dictation = { engine: "deepgram", language: "fr" };
 let finished = false; let finish!: Promise<void>;
 await act(async () => { finish = f.dictation.finishFor("plugin:async").then(() => { finished = true; }); });
 assert.equal(f.state.uploads[0]!.config.engine, engine); assert.equal(f.state.uploads[0]!.config.language, "multi");
 assert.deepEqual([...f.state.uploads[0]!.pcm], [255, 255, 0, 0, 255, 127]);
 await act(async () => { response.resolve(Response.json({ text: "batch final words" })); });
 assert.deepEqual(appended, ["batch final words"]); assert.equal(finished, false); assert.equal(f.state.active, true);
 await act(async () => { delivered.resolve(); await finish; }); assert.equal(finished, true); assert.equal(f.state.active, false);
 assert.equal(f.state.uploads.length, 1);
});

test(`${engine} cancellation aborts upload and prevents late transcript delivery`, async () => {
 const f = await fixture("pl", undefined, engine); await f.mount(); await act(async () => { f.dictation.toggle(); });
 Worklet.all[0]!.audio(new Int16Array([1, 2])); const response = deferred<Response>(); f.state.nextTranscription = response.promise;
 await act(async () => { f.dictation.stop(); }); assert.equal(f.state.uploads.length, 1);
 await act(async () => { f.dictation.cancel(); response.resolve(Response.json({ text: "must not append" })); });
 assert.equal(f.state.uploads[0]!.signal.aborted, true); assert.deepEqual(f.state.appends, ["typed draft"]); assert.equal(f.state.active, false);
});

test(`${engine} reaches the ten-minute PCM cap, drains capture, transcribes once and locks preferences through delivery`, async () => {
 const f = await fixture("pl", undefined, engine); await f.mount(); await act(async () => { f.dictation.toggle(); });
 const response = deferred<Response>(); f.state.nextTranscription = response.promise;
 await act(async () => { Worklet.all[0]!.audio(new Int16Array(10 * 60 * 16000 + 10).fill(1)); });
 assert.equal(f.state.uploads.length, 1); assert.equal(f.state.uploads[0]!.pcm.byteLength, 19_200_000);
 assert.equal(f.dictation.phase, "stopping"); assert.equal(f.state.active, true); assert.equal(f.state.stops, 1);
 await act(async () => { response.resolve(Response.json({ text: "bounded recording" })); });
 assert.deepEqual(f.state.appends, ["typed draft", "bounded recording"]); assert.equal(f.state.active, false);
});
}
test("an external engine change needs fresh confirmation without a notification, and a fresh failure never opens the mic", async () => {
 const f = await fixture(); await f.mount();
 f.state.record.dictation = { engine: "openai", openaiLanguage: "fr" };
 await act(async () => { f.dictation.toggle(); }); assert.equal(Socket.all.length, 0);
 Worklet.all[0]!.audio(new Int16Array([1])); await act(async () => { await f.dictation.finish(); });
 assert.equal(f.state.uploads[0]!.config.engine, "openai"); assert.equal(f.state.uploads[0]!.config.language, "fr");
 f.state.readFails = true; const captures = f.state.captures;
 await act(async () => { f.dictation.toggle(); }); assert.equal(f.state.captures, captures); assert.match(f.dictation.error!, /Could not load/);
});

test("OpenAI missing credentials block the microphone without minting another engine’s token", async () => {
 const f = await fixture("pl", undefined, "openai"); await f.mount();
 f.state.openaiKeyPresent = false; f.state.tokenUrls = [];
 await act(async () => { f.dictation.toggle(); });
 assert.equal(f.state.captures, 0); assert.match(f.dictation.error!, /OpenAI key/); assert.deepEqual(f.state.tokenUrls, []);
});

for (const engine of ["groq", "custom"] as const) for (const control of ["draft", "plugin"] as const) test(`${engine} actual ${control} Send records, uploads fixed configuration, appends once and sends final words`, async () => {
 const f = await fixture("pl", undefined, engine, control);
 const delivery = deferred<void>(); if (control === "plugin") f.state.nextDelivery = delivery.promise;
 f.state.record.dictation = { ...f.state.record.dictation, groqModel: "whisper-large-v3", groqLanguage: "fr", customBaseUrl: "http://localhost:8000/v1", customModel: "my-model", customLanguage: "pl" };
 await f.mount();
 const response = deferred<Response>(); f.state.nextTranscription = response.promise;
 await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="dictation-toggle"]')!.click(); });
 const worklet = Worklet.all.at(-1); assert.ok(worklet, "shared capture starts");
 await act(async () => { worklet.audio(capturedPcm()); });
 const send = document.querySelector<HTMLButtonElement>('[aria-label="Send"]');
 assert.ok(send); await act(async () => { send.closest("form")!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); });
 assert.deepEqual(f.state.sent, []); assert.equal(f.state.uploads.length, 1);
 assert.equal(f.state.uploads[0]!.config.engine, engine); assert.equal(f.state.uploads[0]!.config.language, engine === "groq" ? "fr" : "pl");
 assert.equal(f.state.uploads[0]!.config.groqModel, "whisper-large-v3"); assert.equal(f.state.uploads[0]!.config.customModel, "my-model");
 await act(async () => { response.resolve(Response.json({ text: "final words" })); });
 if (control === "plugin") { assert.deepEqual(f.state.sent, []); assert.equal(f.state.active, true); await act(async () => delivery.resolve()); }
 assert.deepEqual(f.state.sent, ["typed draft final words"]); assert.equal(f.state.uploads.length, 1);
 assert.deepEqual(f.state.tokenUrls, []); assert.equal(f.state.active, false);
});

for (const engine of ["groq", "custom"] as const) test(`${engine} retry cancellation/failure and settings navigation preserve destination failures; successful recording clears only its own`, async () => {
 const f = await fixture("pl", undefined, engine); await f.mount();
 const recordFailure = async (id: string) => {
  await act(async () => { f.dictation.toggleFor({ id, append: text => { f.state.appends.push(text); } }); });
  Worklet.all.at(-1)!.audio(new Int16Array([1]));
  f.state.nextTranscription = Promise.resolve(Response.json({ message: `${engine} failed` }, { status: 502 }));
  await act(async () => { f.dictation.stop(); });
  await assert.rejects(f.dictation.finishFor(id), /failed/);
 };
 await recordFailure("side:first"); await recordFailure("side:other");
 await act(async () => { f.dictation.toggleFor({ id: "side:first", append: () => {} }); f.dictation.cancel(); });
 await assert.rejects(f.dictation.finishFor("side:first"), /failed/);
 f.state.readFails = true;
 await act(async () => { f.dictation.toggleFor({ id: "side:first", append: () => {} }); });
 await assert.rejects(f.dictation.finishFor("side:first"), /failed/);
 f.state.readFails = false; await act(async () => { notifySettingsSaved("dictation"); });
 await assert.rejects(f.dictation.finishFor("side:first"), /failed/);
 f.state.nextTranscription = Promise.resolve(Response.json({ text: "recovered words" }));
 await act(async () => { f.dictation.toggleFor({ id: "side:first", append: text => { f.state.appends.push(text); } }); });
 Worklet.all.at(-1)!.audio(new Int16Array([2]));
 await act(async () => { await f.dictation.finishFor("side:first"); });
 assert.equal(f.dictation.errorFor("side:first"), null); assert.equal(f.state.appends.at(-1), "recovered words");
 await assert.rejects(f.dictation.finishFor("side:other"), /failed/);
});

test("Parakeet missing model blocks capture; failed retry does not acknowledge a captured native failure", async () => {
 const f = await fixture("pl", undefined, "parakeet"); await f.mount();
 f.state.parakeetReady = false;
 await act(async () => { f.dictation.toggle(); });
 assert.equal(f.state.captures, 0); assert.match(f.dictation.error!, /Download.*Parakeet/);
 f.state.parakeetReady = true;
 await act(async () => { f.dictation.toggle(); }); Worklet.all.at(-1)!.samples(new Float32Array([0, 0]));
 f.state.nextTranscription = Promise.resolve(Response.json({ message: "Native worker stopped" }, { status: 502 }));
 await act(async () => { f.dictation.stop(); });
 await assert.rejects(f.dictation.finish(), /Native worker/);
 assert.deepEqual(f.state.appends, ["typed draft"]);
 f.state.parakeetReady = false;
 await act(async () => { f.dictation.toggle(); });
 await assert.rejects(f.dictation.finish(), /Native worker|Download/);
 assert.deepEqual(f.state.appends, ["typed draft"]);
});

test("Groq missing-key error control opens its contextual credential editor without retrying or acknowledging captured failure", async () => {
	const f = await fixture("pl", undefined, "groq", undefined, true); await f.mount();
	// Readiness uses this same missing-key message before capture.
	f.state.groqKeyPresent = false;
	await act(async () => { f.dictation.toggle(); });
	assert.equal(f.dictation.errorFor("main"), "Dictation needs a Groq key");
	assert.equal(f.state.captures, 0);
	f.state.groqKeyPresent = true;
	await act(async () => { f.dictation.toggle(); });
	Worklet.all.at(-1)!.audio(new Int16Array([1]));
	f.state.nextTranscription = Promise.resolve(Response.json({ message: "Dictation needs a Groq key" }, { status: 503 }));
	await act(async () => { f.dictation.stop(); });
	await assert.rejects(f.dictation.finish(), /Groq key/);
	const captures = f.state.captures;
	await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="dictation-toggle"]')!.click(); });
	assert.ok(document.querySelector('[data-testid="dictation-key-groq-editor"]'), "error click opens the dictation Groq editor");
	assert.equal(document.querySelector('[data-testid="dictation-key-openai-editor"]'), null);
	assert.equal(f.state.captures, captures, "settings recovery must not retry the microphone");
	await act(async () => { document.querySelector<HTMLButtonElement>('[data-testid="settings-close"]')!.click(); });
	await assert.rejects(f.dictation.finish(), /Groq key/, "opening/closing Settings is not failure acknowledgment");
	assert.deepEqual(f.state.appends, ["typed draft"]);
	const dismiss = [...document.querySelectorAll("button")].find(button => button.textContent === "Dismiss error"); assert.ok(dismiss);
	await act(async () => { dismiss.click(); });
	await f.dictation.finish();
	assert.deepEqual(f.state.appends, ["typed draft"]);
});
