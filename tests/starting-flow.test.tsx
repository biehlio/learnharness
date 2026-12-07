import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { it } from "node:test";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime.js";
import { Knowledge } from "../components/knowledge.tsx";
import { AppShell, SidebarProvider } from "../components/sidebar.tsx";
import { StartingDraftProvider } from "../components/starting-draft.tsx";
import { NewSession } from "../components/new-session.tsx";
import { mountPluginChrome } from "./helpers/plugin-chrome.tsx";
import { readOpeningPromptEntry } from "../components/opening-prompt.ts";
import { notifySettingsSaved } from "../components/settings-signal.ts";
import type { ModelCatalogEntry, ModelCatalogHttpResponse } from "../src/core/index.ts";

const model: ModelCatalogEntry = { id: "fixture-model", name: "Fixture model", provider: "fixture", input: ["text"], reasoning: false, supportedLevels: ["off"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 8192, maxTokens: 1024 };
const pin = { model: { provider: model.provider, id: model.id }, thinkingLevel: "off" as const };
const readyCatalog: ModelCatalogHttpResponse = { models: [model], defaults: null, rolePins: { researcher: null, demoBuilder: null, visualMaker: null, extractor: null, auditor: null, sideQuestion: null }, slots: { strong: pin, cheap: pin, vision: pin }, providers: [{ id: "fixture", envVar: "FIXTURE_KEY", keyPresent: true }] };

async function startingFlow({ mobile = false, practice = false, configured = true } = {}) {
	const paths: string[] = [];
	let catalog: ModelCatalogHttpResponse | null = null;
	const handoffData = new Map<string, string>();
	let failHandoff = false;
	const handoffStorage = {
		getItem: (key: string) => handoffData.get(key) ?? null,
		setItem: (key: string, value: string) => { if (failHandoff) throw new Error("Synthetic quota failure"); handoffData.set(key, value); },
		removeItem: (key: string) => { handoffData.delete(key); },
	};
	const writes: { path: string; body: unknown }[] = [];
	const router = { bfcacheId: "starting-flow", back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push(path: string) { paths.push(path); }, replace() {}, async prefetch() {} };
	const screen = (mode: "practice" | null, path = practice ? "/chat/new" : "/") => <AppRouterContext.Provider value={router}><PathnameContext.Provider value={path}><SidebarProvider><StartingDraftProvider><AppShell>{path === "/knowledge" ? <Knowledge rendering={false} /> : path === "/chat/existing" ? <div>Existing session</div> : <NewSession key={path} initialConfigured={configured} mode={mode} />}</AppShell></StartingDraftProvider></SidebarProvider></PathnameContext.Provider></AppRouterContext.Provider>;
	const f = await mountPluginChrome({ activate() {} }, screen(practice ? "practice" : null), {
		pathname: practice ? "/chat/new" : "/",
		prepareDom({ window }) {
			const nativeClick = window.HTMLInputElement.prototype.click;
			window.HTMLInputElement.prototype.click = function () { if (this.type === "checkbox") this.checked = !this.checked; nativeClick.call(this); };
			const storage = new Map<string, string>();
			const localStorage = { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) };
			Object.defineProperty(window, "localStorage", { configurable: true, value: localStorage });
			const oldStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
			const oldHandoffStorage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
			Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: handoffStorage });
			const oldObserver = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver");
			Object.defineProperty(globalThis, "localStorage", { configurable: true, value: localStorage });
			Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, value: class { observe() {} unobserve() {} disconnect() {} } });
			Object.defineProperty(window, "matchMedia", { configurable: true, value: () => Object.assign(new EventTarget(), { matches: mobile }) });
			return () => {
				window.HTMLInputElement.prototype.click = nativeClick;
				if (oldHandoffStorage) Object.defineProperty(globalThis, "sessionStorage", oldHandoffStorage); else Reflect.deleteProperty(globalThis, "sessionStorage");
				if (oldStorage) Object.defineProperty(globalThis, "localStorage", oldStorage); else Reflect.deleteProperty(globalThis, "localStorage");
				if (oldObserver) Object.defineProperty(globalThis, "ResizeObserver", oldObserver); else Reflect.deleteProperty(globalThis, "ResizeObserver");
			};
		},
		fetch: async (url, options) => {
			if (options?.method && options.method !== "GET") writes.push({ path: String(url), body: JSON.parse(String(options.body)) });
			if (url === "/api/models") return catalog ? Response.json(catalog) : new Response("catalog unavailable", { status: 503 });
			if (url === "/api/chats" && options?.method === "POST") return new Response("creation refused", { status: 503 });
			if (url === "/api/chats") return Response.json({ chats: [] });
			if (url === "/api/graph/costs") return Response.json({ runs: [] });
			if (url === "/api/graph") return Response.json({ propositions: [{ id: "parity", name: "Parity", statement: "Odd + odd = even.", aliases: [], state: "new", createdAt: "2026-01-01", provenance: [{ chatId: "learn-fixture", messageId: "m1" }] }], chains: [], sessions: { "learn-fixture": "Fixture Learn session" }, fileSources: {} });
			if (url === "/api/graph/sources") return Response.json({ sources: [], organization: { version: 1, folders: [], placements: {} } });
			return Response.json({});
		},
	});
	const element = (selector: string) => { const result = f.document.querySelector<HTMLElement>(selector); assert.ok(result, selector); return result; };
	const click = (selector: string) => f.click(element(selector));
	const back = async () => { const button = [...f.document.querySelectorAll<HTMLElement>("button")].find(button => button.textContent === "Back"); assert.ok(button); await f.click(button); };
	const type = async (value: string) => act(async () => { const input = element('[role="textbox"]'); input.textContent = value; input.dispatchEvent(new window.Event("input", { bubbles: true })); });
	const openMobile = async () => { if (mobile) await act(async () => { window.dispatchEvent(new window.CustomEvent("lh:kbd-toggle-sidebar")); }); };
	return { ...f, paths, writes, element, click, back, type, openMobile, setCatalog: async (value: ModelCatalogHttpResponse) => { catalog = value; await act(async () => { notifySettingsSaved("models"); }); }, failHandoff: (fail: boolean) => { failHandoff = fail; }, navigate: (path: string) => f.render(screen(null, path)), enterPractice: () => f.render(screen("practice")) };
}

for (const mobile of [false, true]) it(`${mobile ? "mobile" : "desktop"} starting flow chooses, goes Back, switches one shared draft, and resets choices through New session and its shortcut`, async () => {
	const f = await startingFlow({ mobile });
	try {
		assert.equal(f.document.querySelector("h1")?.textContent, "What would you like to do?");
		assert.equal(f.document.querySelector('[role="textbox"]'), null);
		await f.click('[data-starting-mode="teach"]');
		await f.type("Keep my topic");
		assert.equal(f.document.querySelector('[data-testid="practice-props-chip"]'), null);
		await f.back();
		await f.click('[data-starting-mode="practice"]');
		await f.click('[data-testid="practice-props-chip"]');
		assert.ok(f.document.querySelector('[data-testid="chain-table-overlay"]'));
		await f.click('[data-testid="chain-table-close"]');
		assert.equal(f.element('[role="textbox"]').textContent, "Keep my topic");
		assert.equal(f.document.querySelector("h1")?.textContent, "New Practice session");
		await f.openMobile();
		assert.ok(!f.document.querySelector('[data-testid="new-session-practice"]'), "only one creation action");
		await f.click('[data-testid="new-session"]');
		assert.equal(f.document.querySelector("h1")?.textContent, "What would you like to do?");
		if (mobile) assert.equal(f.document.querySelector('[role="dialog"]'), null);
		await f.click('[data-starting-mode="teach"]');
		const key = new window.Event("keydown", { bubbles: true, cancelable: true });
		Object.assign(key, { key: "n", ctrlKey: true });
		await act(async () => { f.document.body.dispatchEvent(key); });
		assert.equal(f.document.querySelector("h1")?.textContent, "What would you like to do?");
		await f.click('[data-starting-mode="practice"]');
		assert.equal(f.element('[role="textbox"]').textContent, "Keep my topic");
		assert.deepEqual(f.paths, [], "same-surface actions must not navigate away from the shared draft");
		assert.deepEqual(f.writes, [], "choices, Back, picker and navigation never create sessions");
	} finally { await f.close(); }
});

it("explicit Practice entry exposes Back and retains an editable draft on creation failure", async () => {
	const f = await startingFlow({ practice: true });
	try {
		assert.equal(f.document.querySelector("h1")?.textContent, "New Practice session");
		await f.type("Practice without a previous Learn session");
		await act(async () => { f.element('[data-testid="composer"]').dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); });
		assert.deepEqual(f.writes, [{ path: "/api/chats", body: { title: "Practice without a previous Learn session", kind: "practice" } }]);
		assert.ok(f.document.querySelector('[role="alert"]'));
		assert.equal(f.element('[role="textbox"]').textContent, "Practice without a previous Learn session");
		await f.back();
		await f.click('[data-starting-mode="teach"]');
		assert.equal(f.element('[role="textbox"]').textContent, "Practice without a previous Learn session");
		await f.click('[data-testid="new-session"]');
		assert.equal(f.document.querySelector("h1")?.textContent, "What would you like to do?");
		await f.click('[data-starting-mode="practice"]');
		assert.equal(f.element('[role="textbox"]').textContent, "Practice without a previous Learn session");
		assert.deepEqual(f.paths, []);
	} finally { await f.close(); }
});

it("setup interception preserves the opening draft without creating a session", async () => {
	const f = await startingFlow({ configured: false });
	try {
		await f.click('[data-starting-mode="teach"]');
		await f.type("Explain parity");
		await act(async () => { f.element('[data-testid="composer"]').dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); });
		assert.ok(f.document.querySelector('[data-testid="setup-dialog"]'));
		assert.equal(f.element('[role="textbox"]').textContent, "Explain parity");
		assert.deepEqual(f.writes, []);
		assert.deepEqual(f.paths, []);
	} finally { await f.close(); }
});

it("ordinary New session cancels a pending picker without losing the in-flow draft", async () => {
	const f = await startingFlow();
	const originalFetch = globalThis.fetch;
	let resolveGraph!: (response: Response) => void;
	const graph = new Promise<Response>(resolve => { resolveGraph = resolve; });
	globalThis.fetch = async (url, options) => url === "/api/graph" ? graph : originalFetch(url, options);
	try {
		await f.click('[data-starting-mode="practice"]');
		await f.type("Keep my topic");
		await f.click('[data-testid="practice-props-chip"]');
		await f.click('[data-testid="new-session"]');
		await act(async () => { resolveGraph(Response.json({ propositions: [], chains: [], sessions: {}, fileSources: {} })); });
		assert.equal(f.document.querySelector("h1")?.textContent, "What would you like to do?");
		assert.ok(!f.document.querySelector('[data-testid="chain-table-overlay"]'), "late picker response cannot cover the choices");
		await f.click('[data-starting-mode="practice"]');
		assert.equal(f.element('[role="textbox"]').textContent, "Keep my topic");
		assert.deepEqual(f.writes, []);
	} finally { globalThis.fetch = originalFetch; await f.close(); }
});


it("an explicit Practice entry received by an open starting flow changes its composer without discarding the draft", async () => {
	const f = await startingFlow();
	try {
		await f.click('[data-starting-mode="teach"]');
		await f.type("Keep my topic");
		await f.enterPractice();
		assert.equal(f.document.querySelector("h1")?.textContent, "New Practice session");
		assert.equal(f.element('[role="textbox"]').textContent, "Keep my topic");
		await f.back();
		assert.equal(f.document.querySelector("h1")?.textContent, "What would you like to do?");
		assert.deepEqual(f.writes, []);
	} finally { await f.close(); }
});

it("one unfinished opening draft survives Knowledge, existing-session visits, and both starting entry surfaces", async () => {
	const f = await startingFlow();
	try {
		await f.click('[data-starting-mode="teach"]');
		await f.type("Explain parity across navigation");
		await f.navigate("/knowledge");
		assert.equal(f.document.querySelector('[role="textbox"]'), null);
		await f.click('[data-testid="new-session"]');
		assert.equal(f.paths.at(-1), "/chat/new");
		await f.navigate("/chat/new");
		assert.equal(f.document.querySelector("h1")?.textContent, "What would you like to do?");
		await f.click('[data-starting-mode="practice"]');
		assert.equal(f.element('[role="textbox"]').textContent, "Explain parity across navigation");
		await f.navigate("/chat/existing");
		await f.navigate("/");
		await f.click('[data-starting-mode="teach"]');
		assert.equal(f.element('[role="textbox"]').textContent, "Explain parity across navigation");
		assert.deepEqual(f.writes, []);
	} finally { await f.close(); }
});

it("Practice picks survive navigation and Learn switches without exposing node controls in Learn", async () => {
	const f = await startingFlow();
	try {
		await f.click('[data-starting-mode="practice"]');
		await f.type("Explain parity");
		await f.click('[data-testid="practice-props-chip"]');
		await act(async () => { f.element('[aria-label="Select everything born in Fixture Learn session"]').click(); });
		await f.click('[data-testid="chain-table-close"]');
		assert.equal(f.element('[data-testid="practice-props-chip"]').textContent, "1 node selected");
		await f.navigate("/knowledge");
		await f.navigate("/chat/existing");
		await f.navigate("/chat/new");
		await f.click('[data-starting-mode="practice"]');
		assert.equal(f.element('[data-testid="practice-props-chip"]').textContent, "1 node selected");
		await f.back();
		await f.click('[data-starting-mode="teach"]');
		assert.equal(f.document.querySelector('[data-testid="practice-props-chip"]'), null);
		assert.equal(f.document.querySelector('[data-testid="practice-props-clear"]'), null);
		await f.back();
		await f.click('[data-starting-mode="practice"]');
		assert.equal(f.element('[data-testid="practice-props-chip"]').textContent, "1 node selected");
		await f.click('[data-testid="practice-props-clear"]');
		await f.navigate("/");
		await f.click('[data-starting-mode="practice"]');
		assert.equal(f.element('[data-testid="practice-props-chip"]').textContent, "Pick nodes");
		assert.equal(f.element('[role="textbox"]').textContent, "Explain parity");
		assert.deepEqual(f.writes, []);
	} finally { await f.close(); }
});

it("Learn submits without node context after switching from Practice and leaves Practice picks intact on failure", async () => {
	const f = await startingFlow({ practice: true });
	try {
		await f.type("Explain parity");
		await f.click('[data-testid="practice-props-chip"]');
		await act(async () => { f.element('[aria-label="Select everything born in Fixture Learn session"]').click(); });
		await f.click('[data-testid="chain-table-close"]');
		await f.back();
		await f.click('[data-starting-mode="teach"]');
		assert.equal(f.document.querySelector('[data-testid="practice-props-chip"]'), null);
		assert.equal(f.document.querySelector('[data-testid="practice-props-clear"]'), null);
		await act(async () => { f.element('[data-testid="composer"]').dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); });
		assert.deepEqual(f.writes, [{ path: "/api/chats", body: { title: "Explain parity" } }]);
		await f.back();
		await f.click('[data-starting-mode="practice"]');
		assert.equal(f.element('[data-testid="practice-props-chip"]').textContent, "1 node selected");
		assert.equal(f.element('[role="textbox"]').textContent, "Explain parity");
	} finally { await f.close(); }
});

it("successful creation and opening handoff clear text and picks for the next independent session", async () => {
	const f = await startingFlow({ practice: true });
	const originalFetch = globalThis.fetch;
	let creations = 0;
	globalThis.fetch = async (url, options) => url === "/api/chats" && options?.method === "POST"
		? Response.json({ id: `created_${++creations}` }) : originalFetch(url, options);
	try {
		await f.type("Explain parity");
		await f.click('[data-testid="practice-props-chip"]');
		await act(async () => { f.element('[aria-label="Select everything born in Fixture Learn session"]').click(); });
		await f.click('[data-testid="chain-table-close"]');
		await act(async () => { f.element('[data-testid="composer"]').dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); });
		assert.deepEqual(f.paths, ["/chat/created_1"]);
		assert.deepEqual(readOpeningPromptEntry("created_1"), { text: "Explain parity", attempted: false });
		await f.navigate("/chat/existing");
		await f.navigate("/chat/new");
		await f.click('[data-starting-mode="practice"]');
		assert.equal(f.element('[role="textbox"]').textContent, "");
		assert.equal(f.element('[data-testid="practice-props-chip"]').textContent, "Pick nodes");
		await f.type("Explain parity");
		await f.click('[data-testid="practice-props-chip"]');
		await act(async () => { f.element('[aria-label="Select everything born in Fixture Learn session"]').click(); });
		await f.click('[data-testid="chain-table-close"]');
		await act(async () => { f.element('[data-testid="composer"]').dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); });
		assert.equal(creations, 2, "even identical content is a new independent session after success");
		assert.equal(f.paths.at(-1), "/chat/created_2");
		assert.equal(readOpeningPromptEntry("created_1")?.text, "Explain parity", "clearing unfinished state cannot remove delivery storage");
	} finally { globalThis.fetch = originalFetch; await f.close(); }
});

it("handoff failure retains text and picks across navigation and unchanged retry reuses the created session", async () => {
	const f = await startingFlow({ practice: true });
	const originalFetch = globalThis.fetch;
	const bodies: unknown[] = [];
	globalThis.fetch = async (url, options) => {
		if (url === "/api/chats" && options?.method === "POST") {
			bodies.push(JSON.parse(String(options.body)));
			return Response.json({ id: `created_${bodies.length}` });
		}
		return originalFetch(url, options);
	};
	try {
		await f.type("Explain parity");
		await f.click('[data-testid="practice-props-chip"]');
		await act(async () => { f.element('[aria-label="Select everything born in Fixture Learn session"]').click(); });
		await f.click('[data-testid="chain-table-close"]');
		f.failHandoff(true);
		await act(async () => { f.element('[data-testid="composer"]').dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); });
		assert.ok(f.document.querySelector('[role="alert"]'));
		assert.deepEqual(f.paths, []);
		assert.equal(bodies.length, 1);
		await f.navigate("/knowledge");
		await f.navigate("/chat/new");
		await f.click('[data-starting-mode="practice"]');
		assert.equal(f.element('[role="textbox"]').textContent, "Explain parity");
		assert.equal(f.element('[data-testid="practice-props-chip"]').textContent, "1 node selected");
		f.failHandoff(false);
		await act(async () => { f.element('[data-testid="composer"]').dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); });
		assert.equal(bodies.length, 1, "returning to the draft must not lose unchanged-retry identity");
		assert.deepEqual(f.paths, ["/chat/created_1"]);
		assert.deepEqual(bodies[0], { title: "Explain parity", kind: "practice", graphContext: { propositions: [{ id: "parity", name: "Parity", statement: "Odd + odd = even." }] } });
		assert.deepEqual(readOpeningPromptEntry("created_1"), { text: "Explain parity", attempted: false });
	} finally { globalThis.fetch = originalFetch; await f.close(); }
});

it("leaving and returning during pending creation cannot start a duplicate session", async () => {
	const f = await startingFlow();
	const originalFetch = globalThis.fetch;
	let finish!: (response: Response) => void;
	const pending = new Promise<Response>(resolve => { finish = resolve; });
	let creations = 0;
	globalThis.fetch = async (url, options) => {
		if (url === "/api/chats" && options?.method === "POST") { creations++; return pending; }
		return originalFetch(url, options);
	};
	try {
		await f.click('[data-starting-mode="teach"]');
		await f.type("Only one session");
		await act(async () => {
			const composer = f.element('[data-testid="composer"]');
			composer.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
			composer.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
		});
		assert.equal(creations, 1, "same-render repeated sends share the draft owner's single-flight guard");
		await f.navigate("/knowledge");
		await f.navigate("/chat/new");
		assert.equal(f.document.querySelector("h1")?.textContent, "What would you like to do?");
		assert.equal(f.element('[data-starting-mode="practice"]').hasAttribute("disabled"), true);
		await act(async () => { finish(Response.json({ id: "only_one" })); });
		assert.equal(creations, 1);
		assert.deepEqual(f.paths, ["/chat/only_one"]);
		await f.click('[data-starting-mode="practice"]');
		assert.equal(f.element('[role="textbox"]').textContent, "");
		assert.equal(readOpeningPromptEntry("only_one")?.text, "Only one session");
	} finally { globalThis.fetch = originalFetch; await f.close(); }
});

it("a new window/layout lifetime resets unfinished text and nodes without restoring them from storage", async () => {
	const f = await startingFlow();
	try {
		await f.click('[data-starting-mode="practice"]');
		await f.type("Unfinished only");
		await f.click('[data-testid="practice-props-chip"]');
		await act(async () => { f.element('[aria-label="Select everything born in Fixture Learn session"]').click(); });
		await f.click('[data-testid="chain-table-close"]');
		await f.render(null);
		await f.navigate("/chat/new");
		await f.click('[data-starting-mode="practice"]');
		assert.equal(f.element('[role="textbox"]').textContent, "");
		assert.equal(f.element('[data-testid="practice-props-chip"]').textContent, "Pick nodes");
		assert.deepEqual(f.writes, []);
	} finally { await f.close(); }
});

for (const guard of ["zero keys", "unavailable model"] as const) it(`${guard} preserves the shared text and nodes across navigation until an explicit retry`, async () => {
	const f = await startingFlow();
	try {
		await f.setCatalog({ ...readyCatalog, models: [], providers: guard === "zero keys" ? [] : readyCatalog.providers });
		await f.click('[data-starting-mode="practice"]');
		await f.type("Explain parity");
		await f.click('[data-testid="practice-props-chip"]');
		await act(async () => { f.element('[aria-label="Select everything born in Fixture Learn session"]').click(); });
		await f.click('[data-testid="chain-table-close"]');
		await act(async () => { f.element('[data-testid="composer"]').dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); });
		assert.deepEqual(f.writes, []);
		assert.ok(f.document.querySelector(guard === "zero keys" ? '[data-testid="setup-dialog"]' : '[data-testid="model-menu"]'));
		await f.navigate("/knowledge");
		await f.navigate("/chat/new");
		await f.click('[data-starting-mode="practice"]');
		assert.equal(f.element('[role="textbox"]').textContent, "Explain parity");
		assert.equal(f.element('[data-testid="practice-props-chip"]').textContent, "1 node selected");
		await f.setCatalog(readyCatalog);
		assert.deepEqual(f.writes, [], "configuration changes never send automatically");
		await act(async () => { f.element('[data-testid="composer"]').dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); });
		assert.deepEqual(f.writes, [{ path: "/api/chats", body: { title: "Explain parity", kind: "practice", graphContext: { propositions: [{ id: "parity", name: "Parity", statement: "Odd + odd = even." }] } } }]);
		assert.ok(f.document.querySelector('[role="alert"]'));
		assert.equal(f.element('[role="textbox"]').textContent, "Explain parity");
	} finally { await f.close(); }
});
