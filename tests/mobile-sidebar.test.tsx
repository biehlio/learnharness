import assert from "node:assert/strict";
import { test } from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { SidebarProvider, useSidebar } from "../components/sidebar.tsx";

(globalThis as Record<string, unknown>).React = React;

test("opening and closing the phone sidebar never changes the desktop preference", async () => {
	const { window, document } = parseHTML("<html><body><main></main></body></html>");
	Object.assign(globalThis, { window, document, IS_REACT_ACT_ENVIRONMENT: true });
	const storage = new Map([["lh:sidebar-open", "1"]]);
	Object.assign(globalThis, { localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) } });
	const query = new EventTarget();
	let narrow = true;
	Object.defineProperty(query, "matches", { get: () => narrow });
	Object.defineProperty(window, "matchMedia", { value: (value: string) => {
		assert.equal(value, "(width < 768px)");
		return query;
	} });
	function Toggle() {
		const { open, toggle, closeMobile } = useSidebar();
		return <><button aria-expanded={open} onClick={toggle}>Sidebar</button><button onClick={closeMobile}>Select session</button></>;
	}
	const viewport = Object.assign(new EventTarget(), { height: 550, offsetTop: 0, scale: 1 });
	Object.defineProperty(window, "visualViewport", { value: viewport });
	const root = createRoot(document.querySelector("main")!);
	const expanded = () => document.querySelector("[aria-expanded]")!.getAttribute("aria-expanded");
	const press = (label: string) => act(async () => { [...document.querySelectorAll("button")].find((button) => button.textContent === label)!.click(); });
	try {
		await act(async () => { root.render(<SidebarProvider><Toggle /></SidebarProvider>); });
		const style = document.documentElement.style;
		assert.equal(style.getPropertyValue("--lh-viewport-height"), "550px");
		viewport.height = 300;
		viewport.dispatchEvent(new Event("resize"));
		viewport.offsetTop = 92;
		viewport.dispatchEvent(new Event("scroll"));
		assert.equal(style.getPropertyValue("--lh-viewport-height"), "300px");
		assert.equal(style.getPropertyValue("--lh-viewport-top"), "92px");
		viewport.scale = 2;
		viewport.dispatchEvent(new Event("resize"));
		assert.ok(!style.getPropertyValue("--lh-viewport-top"), "leave pinch zoom alone");
		assert.equal(expanded(), "false");
		await press("Sidebar");
		assert.equal(expanded(), "true");
		await press("Sidebar");
		assert.equal(expanded(), "false");
		await press("Sidebar");
		await press("Select session");
		assert.equal(expanded(), "false");
		assert.equal(storage.get("lh:sidebar-open"), "1");
		await act(async () => { narrow = false; query.dispatchEvent(new Event("change")); });
		assert.equal(expanded(), "true");
	} finally {
		await act(async () => root.unmount());
	}
});
