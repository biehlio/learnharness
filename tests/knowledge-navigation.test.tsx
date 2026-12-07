import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { it } from "node:test";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { AppShell, SidebarProvider } from "../components/sidebar.tsx";
import { mountPluginChrome } from "./helpers/plugin-chrome.tsx";

for (const mobile of [false, true]) it(`${mobile ? "mobile" : "desktop"} sidebar opens Knowledge and existing sessions without creating sessions`, async () => {
	const paths: string[] = [];
	const writes: string[] = [];
	const router = { bfcacheId: "fixture", back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push(path: string) { paths.push(path); }, replace() {}, async prefetch() {} };
	const storage = new Map<string, string>();
	const f = await mountPluginChrome({ activate() {} }, <AppRouterContext.Provider value={router}><SidebarProvider><AppShell><p>Existing page</p></AppShell></SidebarProvider></AppRouterContext.Provider>, {
		pathname: "/chat/existing",
		prepareDom({ window }) {
			const localStorage = { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) };
			Object.defineProperty(window, "localStorage", { configurable: true, value: localStorage });
			const oldStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
			const oldObserver = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver");
			Object.defineProperty(globalThis, "localStorage", { configurable: true, value: localStorage });
			Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, value: class { observe() {} unobserve() {} disconnect() {} } });
			Object.defineProperty(window, "matchMedia", { configurable: true, value: () => Object.assign(new EventTarget(), { matches: mobile }) });
			return () => {
				if (oldStorage) Object.defineProperty(globalThis, "localStorage", oldStorage); else Reflect.deleteProperty(globalThis, "localStorage");
				if (oldObserver) Object.defineProperty(globalThis, "ResizeObserver", oldObserver); else Reflect.deleteProperty(globalThis, "ResizeObserver");
			};
		},
		fetch: async (url, options) => {
			if (options?.method && options.method !== "GET") writes.push(String(url));
			if (url === "/api/chats") return Response.json({ chats: [{ id: "existing", title: "Saved session", kind: "teach", createdAt: "2026-01-01", updatedAt: "2026-01-02", busy: false, messageCount: 1 }] });
			if (url === "/api/graph/sources") return Response.json({ sources: [], organization: { version: 1, folders: [], placements: {} } });
			if (url === "/api/chats/existing") return Response.json({ coverage: { totalMessages: 2, coveredCount: 0, uncoveredCount: 2, coveredTokens: 0, uncoveredTokens: 100, running: false, lastFoldedAt: null } });
			if (url === "/api/graph/coverage/extract") {
				assert.deepEqual(JSON.parse(String(options?.body)), { chatId: "existing" });
				return Response.json({ started: false });
			}
			return Response.json({});
		},
	});
	const openMobile = async () => { if (mobile) await act(async () => { window.dispatchEvent(new window.CustomEvent("lh:kbd-toggle-sidebar")); }); };
	try {
		await openMobile();
		if (mobile) assert.ok(f.document.querySelector('[role="dialog"]'), "phone sidebar opens before navigation");
		const knowledge = f.document.querySelector<HTMLElement>('[data-testid="knowledge-entry"]');
		assert.ok(knowledge, "dedicated Knowledge destination");
		assert.equal(knowledge.textContent?.trim(), "Knowledge");
		assert.equal(knowledge.getAttribute("href"), "/knowledge");
		await f.click(knowledge);
		if (mobile) assert.equal(f.document.querySelector('[role="dialog"]'), null, "navigation dismisses the mobile sidebar");
		await openMobile();
		const session = f.document.querySelector<HTMLElement>('[data-session-id="existing"]');
		assert.ok(session);
		await f.click(session);
		assert.equal(paths.at(-1), "/chat/existing");
		if (mobile) assert.equal(f.document.querySelector('[role="dialog"]'), null);
		await openMobile();
		const newSession = f.document.querySelector<HTMLElement>('[data-testid="new-session"]');
		assert.ok(newSession);
		await f.click(newSession);
		assert.equal(paths.at(-1), "/chat/new", "ordinary creation entry opens choices from an existing session");
		if (mobile) assert.equal(f.document.querySelector('[role="dialog"]'), null);
		const newKey = new window.Event("keydown", { bubbles: true, cancelable: true });
		Object.assign(newKey, { key: "n", ctrlKey: true });
		await act(async () => { f.document.body.dispatchEvent(newKey); });
		assert.equal(paths.at(-1), "/chat/new", "new-session shortcut retains its ordinary destination");
		await openMobile();
		const home = f.document.querySelector<HTMLElement>('a[aria-label="Home"]')!;
		assert.equal(home.getAttribute("href"), "/", "home logo keeps its current destination");
		await f.click(home);
		const key = new window.Event("keydown", { bubbles: true, cancelable: true });
		Object.assign(key, { key: "g", ctrlKey: true });
		await act(async () => { f.document.body.dispatchEvent(key); });
		assert.equal(paths.at(-1), "/knowledge", "graph shortcut opens Knowledge, not home");
		assert.deepEqual(writes, []);
		await openMobile();
		await act(async () => { f.document.querySelector('[data-session-id="existing"]')!.dispatchEvent(new window.Event("contextmenu", { bubbles: true, cancelable: true })); });
		const extract = f.document.querySelector<HTMLElement>('[data-testid="ctx-extract"]');
		assert.ok(extract, "existing-session extraction remains accessible from browsing navigation");
		await f.click(extract);
		assert.deepEqual(writes, ["/api/graph/coverage/extract"], "only explicit extraction writes, never session creation");
	} finally { await f.close(); }
});
