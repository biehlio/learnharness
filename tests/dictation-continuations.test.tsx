import React, { act, useState } from "react";
import assert from "node:assert/strict";
import { test } from "node:test";
import { StartingDraftProvider } from "../components/starting-draft.tsx";
import { Home } from "../components/home.tsx";
import { DraftShell } from "../components/new-session.tsx";
import { Chat } from "../components/chat.tsx";
import { PluginStandardComposer } from "../components/plugin-composer.tsx";
import { notifySettingsSaved } from "../components/settings-signal.ts";
import type { LhMessage } from "../src/core/index.ts";
import { mountPluginChrome } from "./helpers/plugin-chrome.tsx";

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (error: unknown) => void;
	const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
	return { promise, resolve, reject };
}

const error = "Deepgram connection lost (1011)";
class Socket extends EventTarget {
	static OPEN = 1;
	static all: Socket[] = [];
	readyState = 0;
	finishing = false;
	constructor() { super(); Socket.all.push(this); }
	send(data: unknown) { if (data === '{"type":"CloseStream"}') this.finishing = true; }
	close() { this.readyState = 3; }
	open() { this.readyState = Socket.OPEN; this.dispatchEvent(new Event("open")); }
	final(text: string) { this.dispatchEvent(Object.assign(new Event("message"), { data: JSON.stringify({ type: "Results", is_final: true, channel: { alternatives: [{ transcript: text }] } }) })); }
	end(code: number) { this.close(); this.dispatchEvent(Object.assign(new Event("close"), { code })); }
}
class AudioGraph {
	state = "running"; destination = {};
	audioWorklet = { addModule: async () => {} };
	createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
}
class Worklet {
	port = {
		onmessage: (_event: { data: unknown }) => {},
		postMessage: (message: { type: string }) => {
			if (message.type === "flush") {
				this.port.onmessage({ data: { type: "audio", buffer: new Int16Array([1, 2]) } });
				this.port.onmessage({ data: { type: "flushed" } });
			}
		},
	};
	connect() {} disconnect() {}
}
const lesson: LhMessage[] = [{
	id: "question", role: "assistant", api: "openai-completions", provider: "fixture", model: "fixture", timestamp: 1,
	stopReason: "toolUse", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
	content: [{ type: "text", text: "Synthetic lesson." }, { type: "toolCall", id: "pending", name: "recall", arguments: { question: "Explain the result", correctAnswer: "Fixture" } }],
}];

async function fixture(pathname: string, component: React.ReactNode, messages = lesson) {
	Socket.all = [];
	const startup = { settings: undefined as Promise<Response> | undefined,
		mic: undefined as Promise<{ getTracks: () => { stop: () => void }[] }> | undefined, stops: 0 };
	let posts = 0, preparations = 0;
	const f = await mountPluginChrome({ activate(ctx) {
		ctx.registerSubmissionInterceptor({ id: "observe", intercept() { preparations++; return null; } });
	} }, component, {
		pathname,
		prepareDom(dom) {
			const values = new Map<string, string>();
			const previous = new Map<string, PropertyDescriptor | undefined>();
			for (const [key, value] of Object.entries({
				WebSocket: Socket, AudioContext: AudioGraph, AudioWorkletNode: Worklet, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
				navigator: { userAgent: "", platform: "", mediaDevices: { getUserMedia: async () => startup.mic ?? ({ getTracks: () => [{ stop() { startup.stops++; } }] }) } },
				location: new URL(`http://fixture${pathname}`),
				localStorage: { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) },
			})) {
				previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
				Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
			}
			Object.defineProperty(dom.window.HTMLElement.prototype, "getAnimations", { configurable: true, value: () => [] });
			Object.defineProperty(dom.window.HTMLElement.prototype, "animate", { configurable: true, value: () => ({ cancel() {}, finished: Promise.resolve() }) });
			return () => { for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); } };
		},
		fetch: async (input, init) => {
			const url = String(input);
			if (url === "/api/settings") return startup.settings ? (await startup.settings).clone() : Response.json({ settings: { version: 1, dictation: { provider: "deepgram", language: "en" } } });
			if (url === "/api/stt/token") return Response.json({ token: "fixture-token" });
			if (init?.method === "POST") { posts++; return Response.json({ message: "Unexpected POST" }, { status: 500 }); }
			if (url === "/api/models") return Response.json({ providers: [], models: [], slots: {} });
			if (url === "/api/chats/one") return Response.json({ id: "one", messages });
			if (url === "/api/chats/one/side-chats") return Response.json({ threads: [] });
			if (url === "/api/jobs?chatId=one") return Response.json({ jobs: [], turnInFlight: false });
			if (url === "/api/chats") return Response.json({ chats: [] });
			if (url === "/api/graph") return Response.json({ propositions: [], chains: [], sessions: [] });
			if (url === "/api/graph/costs") return Response.json(null);
			throw new Error(`Unexpected fixture request: ${url}`);
		},
	});
	await act(async () => { notifySettingsSaved("dictation"); });
	return { ...f, startup, posts: () => posts, preparations: () => preparations,
		async settle(response = Response.json({ message: error }, { status: 502 })) {
			const socket = Socket.all.at(-1)!;
			assert.ok(socket.finishing, "continuation must first finish the actual recording");
			const body = await response.json() as { text?: string };
			await act(async () => { if (typeof body.text === "string") socket.final(body.text); socket.end(response.ok ? 1000 : 1011); });
		},
		async dictate() {
			await f.click(f.document.querySelector<HTMLElement>('[data-testid="dictation-toggle"]')!);
			assert.ok(f.document.querySelector('[data-testid="dictation-bar"]'), "recording started");
			await act(async () => { Socket.all.at(-1)!.open(); });
		},
	};
}
function field(selector = "[data-file-path-input]") { return document.querySelector<HTMLElement>(selector)!; }
async function type(text: string, selector?: string) {
	await act(async () => { const editor = field(selector); editor.textContent = text; editor.dispatchEvent(new window.Event("input", { bubbles: true })); });
}
function expectFailure() { assert.ok(document.querySelector(`[aria-label="Dictation failed: ${error}"]`)); }
async function dismissError(f: Awaited<ReturnType<typeof fixture>>) {
	const dismiss = [...document.querySelectorAll("button")].find(button => button.textContent === "Dismiss error");
	assert.ok(dismiss); await f.click(dismiss);
}
async function submitForm(button: HTMLButtonElement) {
	assert.equal(button.disabled, false);
	await act(async () => { button.closest("form")!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); });
}

test("Home aborts pending session creation and retains the typed draft on failed speech", async () => {
	const f = await fixture("/", <StartingDraftProvider><Home initialConfigured={false} /></StartingDraftProvider>);
	try {
		await f.click(document.querySelector<HTMLElement>('[data-starting-mode="teach"]')!);
		await type("typed topic"); await f.dictate();
		await act(async () => { field().dispatchEvent(Object.assign(new window.Event("keydown", { bubbles: true, cancelable: true }), { key: "Enter" })); });
		await f.settle(); expectFailure();
		assert.equal(field().textContent, "typed topic"); assert.equal(f.posts(), 0);
		assert.equal(document.querySelector('[role="dialog"]'), null, "no intercepted setup navigation either");
	} finally { await f.close(); }
});

test("DraftShell aborts pending send on provider failure and requires explicit dismissal before a new send", async () => {
	const sent: string[] = [];
	function Draft() { const [text, setText] = useState("typed topic"); return <DraftShell busy={false} text={text} onChange={setText} onSend={() => { sent.push(text); }} />; }
	const f = await fixture("/chat/new", <Draft />);
	try {
		await f.dictate(); const send = () => document.querySelector<HTMLButtonElement>('[aria-label="Send"]')!;
		await submitForm(send()); assert.deepEqual(sent, []); await f.settle(); expectFailure();
		assert.equal(field().textContent, "typed topic"); assert.deepEqual(sent, []);
		await submitForm(send()); assert.deepEqual(sent, []);
		await dismissError(f); await submitForm(send()); assert.deepEqual(sent, ["typed topic"]);
	} finally { await f.close(); }
});

test("Chat answer preparation aborts before interceptors and releases reservation on failed speech", async () => {
	const f = await fixture("/chat/one", <Chat chatId="one" title="Synthetic lesson" initialMessages={lesson} />);
	try {
		const selector = '[data-testid="answer-field"] [data-file-path-input]';
		await type("typed answer", selector); await f.dictate();
		const submit = () => document.querySelector<HTMLButtonElement>('[type="submit"]')!;
		await submitForm(submit()); await f.settle(); expectFailure();
		assert.equal(field(selector).textContent, "typed answer"); assert.equal(f.posts(), 0); assert.equal(f.preparations(), 0);
		assert.equal(submit().disabled, false);
		await submitForm(submit()); assert.equal(f.preparations(), 0, "idle failure blocks another attempt");
		await dismissError(f); await submitForm(submit()); assert.equal(f.preparations(), 1, "dismissal allows a new attempt");
	} finally { await f.close(); }
});

for (const action of ["click", "reading", "body"] as const) test(`native check reveal via ${action} aborts on failed speech`, async () => {
	const messages: LhMessage[] = [
		{ ...lesson[0]!, id: "probe", content: [{ type: "toolCall", id: "done", name: "probe_done", arguments: {} }] } as LhMessage,
		{ id: "done-result", role: "toolResult", toolCallId: "done", toolName: "probe_done", content: [{ type: "text", text: "Done" }], details: { ok: true }, isError: false, timestamp: 2 },
		{ ...lesson[0]!, content: [{ type: "text", text: "Synthetic lesson." }, { type: "toolCall", id: "pending", name: "explain", arguments: { type: "check", nodeId: "node", question: "Explain the result", correctAnswer: "Fixture" } }] } as LhMessage,
	];
	const f = await fixture("/chat/one", <Chat chatId="one" title="Synthetic lesson" initialMessages={messages} />, messages);
	try {
		const selector = '[data-testid="reading-thinking-field"] [data-file-path-input]';
		const reveal = () => document.querySelector<HTMLElement>('[data-testid="teach-check-reveal"]')!;
		const enter = (target: HTMLElement) => act(async () => { target.dispatchEvent(Object.assign(new window.Event("keydown", { bubbles: true, cancelable: true }), { key: "Enter" })); });
		assert.ok(reveal()); await type("existing reading", selector);
		await f.dictate();
		if (action === "click") await f.click(reveal()); else await enter(action === "reading" ? field(selector) : document.body);
		await f.settle(); expectFailure();
		assert.ok(reveal(), "check remains unrevealed"); assert.equal(field(selector).textContent, "existing reading");
		await f.click(reveal()); assert.ok(reveal(), "idle failure still blocks reveal");
		await dismissError(f); await f.click(reveal()); assert.equal(reveal(), null, "explicit dismissal allows reveal");
	} finally { await f.close(); }
});

test("Plugin standard composer keeps its draft and does not report transcription as a plugin callback failure", async () => {
	const sent: string[] = [], reported: unknown[] = [];
	function Draft() { const [value, setValue] = useState("typed message"); return <PluginStandardComposer composer={{ value, onChange: setValue, onSend: () => { sent.push(value); } }} dictation={{ onTranscript: setValue }} model={{ value: undefined, onChange() {} }} thinking={{ model: undefined, value: "off", onChange() {} }} onError={error => reported.push(error)} />; }
	const f = await fixture("/plugins/fixture/overview", <Draft />);
	try {
		await f.dictate(); const send = () => document.querySelector<HTMLButtonElement>('[aria-label="Send"]')!;
		await submitForm(send()); await f.settle(); expectFailure();
		assert.equal(field('[role="textbox"]').textContent, "typed message"); assert.deepEqual(sent, []); assert.deepEqual(reported, []);
		await submitForm(send()); assert.deepEqual(sent, []);
		await dismissError(f); await submitForm(send()); assert.deepEqual(sent, ["typed message"]);
	} finally { await f.close(); }
});

test("side send, close and navigation leave the companion and draft intact on failed speech", async () => {
	const messages: LhMessage[] = [
		{ ...lesson[0]!, id: "earlier", content: [{ type: "text", text: "Earlier lesson." }], stopReason: "stop" } as LhMessage,
		{ role: "user", id: "learner", timestamp: 2, content: "I follow." },
		...lesson,
	];
	const f = await fixture("/chat/one", <Chat chatId="one" title="Synthetic lesson" initialMessages={messages} />, messages);
	try {
		const earlier = () => document.querySelector<HTMLElement>('[data-side-segment-id="earlier"]')!;
		const current = () => document.querySelector<HTMLElement>('[data-side-segment-id="question"]')!;
		await f.click(earlier());
		const input = () => document.querySelector<HTMLTextAreaElement>('[data-testid="side-thread-input"]')!;
		assert.ok(input());
		const mic = () => document.querySelector<HTMLElement>('[data-testid="side-dictation-toggle"]')!;
		await f.click(mic()); await act(async () => { Socket.all.at(-1)!.open(); }); await f.click(mic()); await f.settle(Response.json({ text: "existing question" }));
		assert.equal(input().value, "existing question");
		const send = () => document.querySelector<HTMLElement>('[aria-label="Send side question"]')!;
		const close = () => document.querySelector<HTMLElement>('[aria-label="Close side conversation"]')!;
		for (const action of [send, close, current]) {
			await f.click(mic()); await act(async () => { Socket.all.at(-1)!.open(); });
			await f.click(action()); await f.settle();
			assert.ok(input(), "companion remains open");
			assert.equal(input().value, "existing question");
			assert.ok(document.querySelector('[data-testid="side-thread"]')!.textContent!.includes(error));
			assert.equal(f.posts(), 0);
		}
		await f.click(current()); assert.ok(document.querySelector('[data-testid="side-current-step"]'), "idle failure still blocks navigation to another side destination");
		await f.click(close()); assert.ok(input(), "idle failure still blocks close");
		await dismissError(f); await f.click(close()); assert.equal(input(), null, "explicit dismissal allows close");
	} finally { await f.close(); }
});


for (const setup of ["settings", "microphone"] as const) for (const olderFailure of [false, true]) test(`actual Send waits for ${setup} failure without creating a new latch (older failure: ${olderFailure})`, async () => {
	const sent: string[] = [];
	function Draft() { const [text, setText] = useState("typed topic"); return <DraftShell busy={false} text={text} onChange={setText} onSend={() => { sent.push(text); }} />; }
	const f = await fixture("/chat/new", <Draft />);
	try {
		const send = () => document.querySelector<HTMLButtonElement>('[aria-label="Send"]')!;
		if (olderFailure) { await f.dictate(); await submitForm(send()); await f.settle(); }
		const settings = deferred<Response>(); const mic = deferred<{ getTracks: () => { stop: () => void }[] }>();
		if (setup === "settings") { f.startup.settings = settings.promise; await act(async () => { notifySettingsSaved("dictation"); }); }
		else f.startup.mic = mic.promise;
		await f.click(document.querySelector<HTMLElement>('[data-testid="dictation-toggle"]')!);
		await submitForm(send());
		assert.deepEqual(sent, [], "setup has not settled; Send must wait");
		await act(async () => { if (setup === "settings") settings.resolve(Response.json({}, { status: 500 })); else mic.reject(new DOMException("denied", "NotAllowedError")); });
		assert.deepEqual(sent, [], "failed setup rejects the pending Send");
		assert.ok(document.querySelector('[aria-label^="Dictation failed:"]'));
		await submitForm(send());
		if (olderFailure) {
			assert.deepEqual(sent, [], "older incomplete recording remains unacknowledged");
			await dismissError(f); await submitForm(send());
		}
		assert.deepEqual(sent, ["typed topic"], "later explicit Send uses unchanged typed text after pre-capture failure");
	} finally { await f.close(); }
});

for (const setup of ["settings", "microphone"] as const) test(`actual Send waits for successful ${setup} startup, then immediately drains capture and delivers final words`, async () => {
	const sent: string[] = [];
	function Draft() {
		const [text, setText] = useState("typed topic"); const live = React.useRef(text); live.current = text;
		return <DraftShell busy={false} text={text} onChange={next => { live.current = next; setText(next); }} onSend={() => { sent.push(live.current); }} />;
	}
	const f = await fixture("/chat/new", <Draft />);
	try {
		const settings = deferred<Response>(); const mic = deferred<{ getTracks: () => { stop: () => void }[] }>();
		if (setup === "settings") { f.startup.settings = settings.promise; await act(async () => { notifySettingsSaved("dictation"); }); } else f.startup.mic = mic.promise;
		await f.click(document.querySelector<HTMLElement>('[data-testid="dictation-toggle"]')!);
		await submitForm(document.querySelector<HTMLButtonElement>('[aria-label="Send"]')!);
		assert.deepEqual(sent, []);
		await act(async () => { if (setup === "settings") settings.resolve(Response.json({ settings: { version: 1, dictation: { provider: "deepgram", language: "en" } } })); else mic.resolve({ getTracks: () => [{ stop() { f.startup.stops++; } }] }); });
		await act(async () => { Socket.all.at(-1)!.open(); });
		assert.equal(Socket.all.at(-1)!.finishing, true, "successful setup immediately finalizes requested finish");
		assert.deepEqual(sent, []);
		await f.settle(Response.json({ text: "final words" }));
		assert.deepEqual(sent, ["typed topic final words"]); assert.equal(f.startup.stops, 1);
	} finally { await f.close(); }
});
