import React, { act, useState } from "react";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { parseHTML } from "linkedom";
import { InteractionLayersProvider, useInteractionLayers, type InteractionLayersController } from "../components/interaction-layers.tsx";
import { HostDialog } from "../components/host-dialog.tsx";
import { KeysSection } from "../components/settings/keys-section.tsx";
import { installModalDom } from "./modal-dom.ts";
import { dictationEngineChoice, resolveDictationRouting, type DictationSettings } from "../src/core/index.ts";

import { notifySettingsSaved } from "../components/settings-signal.ts";
import { setDictationActive } from "../components/dictation-state.ts";

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => { await cleanup?.(); cleanup = undefined; });
function deferred<T>() { let resolve!: (value: T) => void; return { promise: new Promise<T>(done => { resolve = done; }), resolve }; }
async function fixture() {
	const dom = parseHTML("<html><body><div id='root'></div></body></html>");
	const values = { React, window: dom.window, document: dom.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element,
		Event: dom.window.Event, IS_REACT_ACT_ENVIRONMENT: true, getSelection: () => ({ anchorNode: null, focusNode: null, anchorOffset: 0, focusOffset: 0 }) };
	const saved = new Map(Object.keys(values).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
	Object.assign(globalThis, values);
	const restore = installModalDom(dom);
	Object.defineProperty(dom.document, "oninput", { configurable: true, value: null });
	const originalFetch = globalThis.fetch;
	const state = {
		section: { engine: "custom", customBaseUrl: "http://fixture.invalid/v1", customModel: "fixture-model" } as DictationSettings,
		keyPresent: false,
		writes: [] as { path: string; method: string; body: unknown }[],
		nextKeyRead: undefined as Promise<Response> | undefined,
		nextKeyWrite: undefined as Promise<Response> | undefined,
		failWrite: false,
	};
	globalThis.fetch = async (input, init) => {
		const path = String(input);
		const method = init?.method ?? "GET";
		if (method !== "GET") {
			const body: unknown = JSON.parse(String(init?.body));
			state.writes.push({ path, method, body });
			if (path === "/api/settings/dictation") {
				if (state.failWrite) return Response.json({}, { status: 500 });
				const patch = body as DictationSettings;
				const merged = { ...resolveDictationRouting(state.section).preferences, ...patch };
				state.section = patch.engine ? dictationEngineChoice(merged, patch.engine) : merged;
				return Response.json({ settings: { version: 1, dictation: state.section }, dictationRouting: resolveDictationRouting(state.section) });
			}
			if (path === "/api/stt/custom-key") { if (state.nextKeyWrite) return state.nextKeyWrite; state.keyPresent = method === "PUT"; return Response.json({ keyPresent: state.keyPresent }); }
			assert.fail(`unexpected write ${path}`);
		}
		if (path === "/api/settings") return Response.json({ settings: { version: 1, dictation: state.section }, dictationRouting: resolveDictationRouting(state.section) });
		if (path === "/api/keys") return Response.json({ keys: [], providers: [] });
		if (path === "/api/stt/custom-key") return state.nextKeyRead ?? Response.json({ keyPresent: state.keyPresent });
		return Response.json({});
	};
	const { createRoot } = await import("react-dom/client");
	const root = createRoot(document.querySelector("#root")!);
	let interactions!: InteractionLayersController;
	function Settings() {
		interactions = useInteractionLayers();
		const [open, setOpen] = useState(true);
		return <HostDialog open={open} onClose={() => { setOpen(false); return "closed"; }} aria-label="Settings"><KeysSection /></HostDialog>;
	}
	const byTest = (id: string) => {
		const element = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
		assert.ok(element, id);
		return element;
	};
	const field = (name: string) => {
		const element = document.querySelector<HTMLInputElement>(`input[aria-label="Transcription server ${name}"]`);
		assert.ok(element, name);
		return element;
	};
	const click = async (element: HTMLElement) => { await act(async () => element.click()); };
	async function type(element: HTMLInputElement, value: string) {
		await act(async () => {
			element.focus();
			Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!.call(element, value);
			element.dispatchEvent(new window.Event("input", { bubbles: true }));
		});
	}
	async function key(element: Element, key: string) {
		const event = new window.Event("keydown", { bubbles: true, cancelable: true });
		Object.assign(event, { key });
		await act(async () => { interactions.captureKeyDown(event as KeyboardEvent); element.dispatchEvent(event); });
		return event;
	}
	async function selectEngine(engine: string) {
		await click(byTest("dictation-engine"));
		await click(byTest(`dictation-engine-${engine}`));
	}
	const toggle = () => click(byTest("dictation-custom-editor-toggle"));
	const folded = () => document.querySelector('[data-testid="dictation-custom-editor"]') === null;
	cleanup = async () => {
		await act(async () => { setDictationActive(false); root.unmount(); await new Promise(resolve => setTimeout(resolve, 5)); });
		globalThis.fetch = originalFetch;
		restore();
		for (const [key, descriptor] of saved) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
		}
	};
	await act(async () => root.render(<InteractionLayersProvider><Settings /></InteractionLayersProvider>));
	await act(async () => { notifySettingsSaved("dictation"); });
	return { state, byTest, field, click, type, key, selectEngine, toggle, folded };
}

test("dictation editors claim leaf Escape, retain drafts through folding and engine switches, and write only on explicit Enter/Save", async () => {
	const { state, byTest, field, click, type, key, selectEngine, toggle, folded } = await fixture();
		assert.equal(folded(), true);
		await toggle();
		assert.equal(document.activeElement, field("base URL"));
		await type(field("key"), "draft-key");
		assert.equal((await key(field("key"), "Escape")).defaultPrevented, true);
		assert.equal(folded(), true);
		assert.ok(document.querySelector('[role="dialog"]'));
		assert.equal(document.activeElement, byTest("dictation-custom-editor-toggle"));
		await toggle();
		assert.equal(field("key").value, "draft-key");
		await type(field("base URL"), "http://changed.invalid/v1/");
		await type(field("model"), "changed-model");
		assert.equal(field("key").disabled, true, "a dirty endpoint cannot reuse or send the key");
		await click(byTest("dictation-engine"));
		await key(byTest("dictation-engine-custom"), "Escape");
		assert.equal(folded(), false, "higher menu closes before editor");
		await key(document.querySelector('[data-testid="group-search"]')!, "Escape");
		assert.equal(folded(), true, "open editor owns Escape even with focus elsewhere");
		assert.deepEqual(state.writes, []);
		await selectEngine("deepgram");
		assert.equal(document.querySelector('[data-testid="dictation-custom-editor-toggle"]'), null);
		await click(byTest("key-deepgram_api_key-row"));
		await type(byTest("key-deepgram_api_key-input") as HTMLInputElement, "draft-deepgram");
		await selectEngine("custom");
		assert.equal(document.querySelector('[data-testid="key-deepgram_api_key-input"]'), null);
		assert.equal(folded(), true);
		await toggle();
		assert.equal(field("base URL").value, "http://changed.invalid/v1/");
		assert.equal(field("model").value, "changed-model");
		assert.equal(field("key").value, "draft-key");
		assert.equal(state.writes.length, 2, "only engine changes are persisted while folding/switching");
		assert.equal((await key(field("model"), "Enter")).defaultPrevented, true);
		assert.equal(state.section.customBaseUrl, "http://changed.invalid/v1");
		assert.equal(state.section.customModel, "changed-model");
		assert.equal(field("key").value, "", "changing the saved endpoint discards the old key draft");
		assert.equal(state.writes.length, 3);
		await type(field("key"), "new-key");
		assert.equal((await key(field("key"), "Enter")).defaultPrevented, true);
		assert.deepEqual(state.writes[3], { path: "/api/stt/custom-key", method: "PUT", body: { baseUrl: "http://changed.invalid/v1", key: "new-key" } });
		assert.equal(field("key").value, "");
		await type(field("model"), "discard-this");
		const cancel = [...byTest("dictation-custom-editor").querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Cancel");
		assert.ok(cancel); await click(cancel);
		await toggle(); assert.equal(field("model").value, "changed-model");
		await selectEngine("deepgram");
		assert.equal(document.querySelector('[data-testid="key-deepgram_api_key-input"]'), null, "switching back is folded");
		await click(byTest("key-deepgram_api_key-row"));
		assert.equal((byTest("key-deepgram_api_key-input") as HTMLInputElement).value, "draft-deepgram");
		assert.equal(state.writes.length, 5);
		await key(byTest("key-deepgram_api_key-input"), "Escape");
		assert.ok(document.querySelector('[role="dialog"]'));
		await key(document.body, "Escape");
		assert.equal(document.querySelector('[role="dialog"]'), null);
});

test("custom credential status must be confirmed before its editor can save a key", async () => {
 const { state, field, selectEngine, toggle } = await fixture();
 await selectEngine("groq"); state.nextKeyRead = Promise.resolve(Response.json({}));
 await selectEngine("custom"); await toggle();
 assert.equal(field("key").disabled, true);
 assert.match(document.querySelector('[data-testid="dictation-custom-editor"]')!.textContent!, /Could not check transcription server key/);
});

test("custom endpoint changes invalidate pending status reads and accepted key writes cannot be overwritten by engine-switch reads", async () => {
 const { state, field, byTest, click, type, key, selectEngine, toggle } = await fixture();
 await selectEngine("groq");
 const oldStatus = deferred<Response>(); state.nextKeyRead = oldStatus.promise;
 await selectEngine("custom"); await toggle(); assert.equal(field("key").disabled, true);
 state.nextKeyRead = undefined;
 state.section = { ...state.section, customBaseUrl: "http://other.invalid/v1" };
 await act(async () => { notifySettingsSaved("dictation"); });
 assert.equal(field("base URL").value, "http://other.invalid/v1"); assert.equal(field("key").placeholder, "Not set");
 await act(async () => oldStatus.resolve(Response.json({ keyPresent: true })));
 assert.equal(field("key").placeholder, "Not set", "old server status cannot authorize a new target");
 await type(field("key"), "new-server-key");
 const write = deferred<Response>(); state.nextKeyWrite = write.promise;
 await key(field("key"), "Enter"); assert.equal(field("key").disabled, true);
 await selectEngine("groq"); await selectEngine("custom"); await toggle();
 assert.equal(field("key").disabled, true);
 state.keyPresent = true; state.nextKeyWrite = undefined;
 await act(async () => write.resolve(Response.json({ keyPresent: true })));
 assert.equal(field("key").value, ""); assert.equal(field("key").placeholder, "Configured");
 const deleteKey = [...byTest("dictation-custom-editor").querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Delete key")!;
 await click(deleteKey); assert.equal(field("key").placeholder, "Not set");
});

test("Groq model choices and each batch language persist independently through contextual switching and fresh reload", async () => {
 const { state, byTest, click, selectEngine } = await fixture();
 await selectEngine("groq");
 assert.match(byTest("dictation-groq-model").textContent!, /whisper-large-v3-turbo/);
 assert.match(byTest("dictation-language").textContent!, /Automatic/);
 await click(byTest("dictation-groq-model"));
 assert.equal(document.querySelectorAll('[data-testid="dictation-groq-model-menu"] button').length, 2);
 await click(byTest("dictation-groq-model-whisper-large-v3"));
 await click(byTest("dictation-language")); await click(byTest("dictation-language-fr"));
 await selectEngine("custom"); assert.match(byTest("dictation-language").textContent!, /Automatic/);
 await click(byTest("dictation-language")); await click(byTest("dictation-language-pl"));
 await selectEngine("openai"); assert.match(byTest("dictation-language").textContent!, /Automatic/);
 await selectEngine("groq"); await act(async () => { notifySettingsSaved("dictation"); });
 assert.match(byTest("dictation-groq-model").textContent!, /whisper-large-v3(?!-turbo)/);
 assert.match(byTest("dictation-language").textContent!, /French/);
 assert.equal(state.section.customLanguage, "pl"); assert.equal(state.section.customModel, "fixture-model");
 state.failWrite = true;
 await click(byTest("dictation-groq-model")); await click(byTest("dictation-groq-model-whisper-large-v3-turbo"));
 assert.match(byTest("dictation-groq-model").textContent!, /whisper-large-v3(?!-turbo)/);
 assert.match(byTest("row-dictation-provider").textContent!, /Could not save/);
 await act(async () => { setDictationActive(true); });
 assert.equal((byTest("dictation-groq-model") as HTMLButtonElement).disabled, true);
 assert.equal((byTest("dictation-engine") as HTMLButtonElement).disabled, true);
 assert.equal((byTest("dictation-language") as HTMLButtonElement).disabled, true);
});

test("custom failed endpoint saves retain drafts and cannot save a key for an unconfirmed URL", async () => {
 const { state, byTest, field, type, key, toggle } = await fixture();
 await toggle(); await type(field("base URL"), "http://changed.invalid/v1/"); await type(field("model"), "new-model");
 state.failWrite = true; await key(field("model"), "Enter");
 assert.equal(state.section.customBaseUrl, "http://fixture.invalid/v1");
 assert.equal(field("base URL").value, "http://changed.invalid/v1/"); assert.equal(field("key").disabled, true);
 assert.match(byTest("row-dictation-provider").textContent!, /Could not save/);
 state.failWrite = false; await key(field("model"), "Enter");
 assert.equal(state.section.customBaseUrl, "http://changed.invalid/v1"); assert.equal(field("key").disabled, false);
 await act(async () => { setDictationActive(true); });
 for (const name of ["base URL", "model", "key"]) assert.equal(field(name).disabled, true);
});

test("custom key mutation errors remain visible after the follow-up status read and do not discard the key draft", async () => {
 const { state, byTest, field, type, key, toggle } = await fixture();
 await toggle(); await type(field("key"), "draft-key");
 state.nextKeyWrite = Promise.resolve(Response.json({ message: "Unable to save the custom transcription credential." }, { status: 500 }));
 await key(field("key"), "Enter");
 assert.match(byTest("dictation-custom-editor").textContent!, /Unable to save the custom transcription credential/);
 assert.equal(field("key").value, "draft-key");
});
