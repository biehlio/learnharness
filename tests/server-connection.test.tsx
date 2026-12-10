import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { test } from "node:test";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { ReconnectNotice, ServerEventsProvider, useServerConnection, useServerResync, type NotifySource } from "../components/server-events.tsx";

const { window, document } = parseHTML("<html><body></body></html>");
Object.assign(globalThis, { window, document, HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
let electron = false;
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { get userAgent() { return electron ? "Electron" : "Mobile Safari"; } } });
Object.defineProperty(document, "visibilityState", { configurable: true, writable: true, value: "visible" });

function source() {
	let opened = () => {};
	let failed = () => {};
	return {
		closed: false,
		close() { this.closed = true; },
		onOpen(callback: () => void) { opened = callback; },
		onError(callback: () => void) { failed = callback; },
		onEvent() {},
		open() { opened(); },
		fail() { failed(); },
	} satisfies NotifySource & { closed: boolean; open(): void; fail(): void };
}

async function mount() {
	const sources: ReturnType<typeof source>[] = [];
	let resyncs = 0;
	const connect = () => { const next = source(); sources.push(next); return next; };
	function Consumer() {
		const connection = useServerConnection()!;
		useServerResync(() => { resyncs++; });
		return connection.unreachable ? <ReconnectNotice retry={connection.retry} reconnecting={connection.reconnecting} /> : <span>Connected</span>;
	}
	const host = document.createElement("div"); document.body.append(host);
	const root = createRoot(host);
	await act(async () => root.render(<ServerEventsProvider connect={connect}><Consumer /></ServerEventsProvider>));
	return {
		host, sources, resyncs: () => resyncs,
		async fail() { await act(async () => sources.at(-1)!.fail()); },
		async open() { await act(async () => sources.at(-1)!.open()); },
		async retry() { await act(async () => host.querySelector<HTMLButtonElement>("button")!.click()); },
		async event(target: Window | Document, name: string) { await act(async () => target.dispatchEvent(new window.Event(name))); },
		async cleanup() { await act(async () => root.unmount()); host.remove(); },
	};
}

test("Retry replaces the failed source, reports progress, ignores old callbacks and clears on open", async () => {
	const fixture = await mount();
	try {
		await fixture.open();
		assert.equal(fixture.resyncs(), 1);
		await fixture.fail();
		assert.match(fixture.host.textContent!, /Live updates disconnected/);
		assert.doesNotMatch(fixture.host.textContent!, /Server unreachable/);
		await fixture.retry();
		assert.equal(fixture.sources.length, 2);
		assert.equal(fixture.sources[0]!.closed, true);
		assert.match(fixture.host.textContent!, /Reconnecting…/);
		assert.equal(fixture.host.querySelector<HTMLButtonElement>("button")!.disabled, true);
		await act(async () => fixture.sources[0]!.open());
		assert.match(fixture.host.textContent!, /Reconnecting…/, "an old source cannot clear the current attempt");
		await fixture.open();
		assert.equal(fixture.host.textContent, "Connected");
		assert.equal(fixture.resyncs(), 2);
	} finally { await fixture.cleanup(); }
});

test("a hanging retry becomes actionable again after ten seconds without claiming recovery", async (context) => {
	context.mock.timers.enable({ apis: ["setTimeout"] });
	const fixture = await mount();
	try {
		await fixture.fail(); await fixture.retry();
		await act(async () => context.mock.timers.tick(9_999));
		assert.equal(fixture.host.querySelector<HTMLButtonElement>("button")!.disabled, true);
		await act(async () => context.mock.timers.tick(1));
		assert.equal(fixture.host.querySelector<HTMLButtonElement>("button")!.disabled, false);
		assert.match(fixture.host.textContent!, /Live updates disconnected/);
		await fixture.retry();
		assert.equal(fixture.sources.length, 3);
		assert.equal(fixture.sources[1]!.closed, true);
		await fixture.open();
		assert.equal(fixture.host.textContent, "Connected");
	} finally { await fixture.cleanup(); }
});

test("retry errors stop progress and allow another explicit retry immediately", async () => {
	const fixture = await mount();
	try {
		await fixture.fail(); await fixture.retry(); await fixture.fail();
		assert.equal(fixture.host.querySelector<HTMLButtonElement>("button")!.disabled, false);
		assert.match(fixture.host.textContent!, /Live updates disconnected/);
	} finally { await fixture.cleanup(); }
});

test("online and foreground return replace stale mobile streams; backgrounding alone does not", async () => {
	const fixture = await mount();
	try {
		await fixture.open();
		await fixture.event(window, "offline");
		assert.match(fixture.host.textContent!, /Live updates disconnected/);
		await fixture.event(window, "online");
		assert.equal(fixture.sources.length, 2);
		assert.equal(fixture.sources[0]!.closed, true);
		await fixture.open();
		Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
		await fixture.event(document, "visibilitychange");
		assert.equal(fixture.sources.length, 2);
		Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
		await fixture.event(document, "visibilitychange");
		assert.equal(fixture.sources.length, 3);
		assert.equal(fixture.sources[1]!.closed, true);
		await fixture.open();
		assert.equal(fixture.resyncs(), 3);
		assert.equal(fixture.host.textContent, "Connected");
	} finally { await fixture.cleanup(); }
});

test("Electron keeps its existing transport behavior without browser reconnect notices", async () => {
	electron = true;
	const fixture = await mount();
	try {
		await fixture.fail();
		await fixture.event(window, "offline"); await fixture.event(window, "online");
		await fixture.event(document, "visibilitychange");
		assert.equal(fixture.sources.length, 1);
		assert.equal(fixture.host.textContent, "Connected");
	} finally { await fixture.cleanup(); electron = false; }
});

test("unmount closes the channel and removes reconnect listeners", async () => {
	const fixture = await mount();
	await fixture.cleanup();
	assert.equal(fixture.sources[0]!.closed, true);
	await fixture.event(window, "online"); await fixture.event(document, "visibilitychange");
	assert.equal(fixture.sources.length, 1);
});
