import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { test } from "node:test";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai";
import { Chat } from "../components/chat.tsx";
import { Reasoning, ReasoningContent, ReasoningTrigger } from "../components/ai-elements/reasoning.tsx";
import { readSourceText, sourceElements } from "../components/selection-text.ts";
import type { LhMessage } from "../src/core/index.ts";
import { mountPluginChrome } from "./helpers/plugin-chrome.tsx";

test("main Chat streams Markdown with dock-only activity and static expandable reasoning", async () => {
	const previous: LhMessage = { ...fauxAssistantMessage("before **literal"), id: "previous" };
	const messages = [previous];
	let writer!: ReadableStreamDefaultController<Uint8Array>;
	const stream = new ReadableStream<Uint8Array>({ start(controller) { writer = controller; } });
	const frame = (type: string, message: LhMessage) => act(async () => {
		writer.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ type, message })}\n\n`));
	});
	const savedObserver = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver");
	Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
	let fixture: Awaited<ReturnType<typeof mountPluginChrome>> | undefined;
	try {
		fixture = await mountPluginChrome({ activate() {} }, <Chat chatId="one" title="Markdown fixture" initialMessages={messages} initiallyInFlight />, {
			pathname: "/chat/one",
			prepareDom(dom) {
				const prototype = dom.window.HTMLElement.prototype;
				const saved = [[dom.window, "location"], [dom.window, "localStorage"], [prototype, "getAnimations"], [prototype, "offsetWidth"]]
					.map(([object, key]) => ({ object: object as object, key: key as string, descriptor: Object.getOwnPropertyDescriptor(object, key as string) }));
				const values = new Map<string, string>();
				Object.defineProperty(dom.window, "location", { configurable: true, value: new URL("http://fixture/chat/one") });
				Object.defineProperty(dom.window, "localStorage", { configurable: true, value: { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) } });
				Object.defineProperty(prototype, "getAnimations", { configurable: true, value: () => [] });
				Object.defineProperty(prototype, "offsetWidth", { configurable: true, get() { return this.clientWidth; } });
				return () => { for (const { object, key, descriptor } of saved) { if (descriptor) Object.defineProperty(object, key, descriptor); else Reflect.deleteProperty(object, key); } };
			},
			fetch: async input => {
				const url = String(input);
				if (url === "/api/models") return Response.json({ providers: [], models: [], slots: {} });
				if (url === "/api/settings") return Response.json({});
				if (url === "/api/chats/one") return Response.json({ id: "one", messages });
				if (url === "/api/chats/one/side-chats") return Response.json({ threads: [] });
				if (url === "/api/jobs?chatId=one") return Response.json({ jobs: [], turnInFlight: true });
				if (url === "/api/chats/one/stream") return new Response(stream);
				assert.fail(`Unexpected fixture request: ${url}`);
			},
		});
		const { document } = fixture;
		const assertDockOwnsActivity = () => {
			const spinners = [...document.querySelectorAll('[data-testid="braille-spinner"][aria-label="Thinking"]')];
			assert.equal(spinners.length, 1, "only the composer dock animates main AI activity, including while reasoning streams");
			assert.ok(document.querySelector("[data-attachment-composer]")!.previousElementSibling?.contains(spinners[0]!), "activity stays immediately above the composer");
		};
		assertDockOwnsActivity();
		const source = () => sourceElements(document, "active");
		const partial = { ...fauxAssistantMessage("a **bold"), id: "active" };
		assert.equal(readSourceText(sourceElements(document, "previous")).text, "before **literal");
		await frame("message_start", partial);
		assert.equal(source()[0]?.querySelector("strong")?.textContent, "bold");
		assert.equal(readSourceText(sourceElements(document, "previous")).text, "before **literal");

		// Provider-native reasoning may follow prose, but the transcript puts it above prose.
		const thinking = { ...partial, content: [...partial.content, { type: "thinking" as const, thinking: "One more thought" }] };
		await frame("message_update", thinking);
		assert.equal(readSourceText(source()).text, "a **bold", "the preceding prose is already complete");
		assertDockOwnsActivity();
		assert.doesNotMatch(document.body.textContent ?? "", /Thinking\.\.\./);
		const disclosure = [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes("AGENT’S THINKING"))!;
		assert.ok(disclosure, "streaming reasoning has a static, accessible disclosure label");
		assert.equal(disclosure.getAttribute("aria-expanded"), "false");
		await fixture.click(disclosure);
		assert.equal(disclosure.getAttribute("aria-expanded"), "true");
		assert.match(document.getElementById(disclosure.getAttribute("aria-controls")!)!.textContent!, /One more thought/);
		assert.equal(disclosure.querySelector('[role="status"]'), null, "expanded reasoning has no competing activity announcement");
		await fixture.click(disclosure);
		assert.equal(disclosure.getAttribute("aria-expanded"), "false");

		const output = { ...thinking, stopReason: "toolUse" as const, content: [...thinking.content, fauxToolCall("send_to_user", { message: "next **emphasis" }, { id: "send" })] };
		await frame("message_update", output);
		assert.equal(source()[0]?.querySelector("strong"), null);
		assert.equal(source()[1]?.querySelector("strong")?.textContent, "emphasis");
		await frame("message_end", output);
		assertDockOwnsActivity();
		assert.equal(disclosure.textContent?.trim(), "AGENT’S THINKING", "the disclosure label does not change when reasoning finishes");
		// No [DONE] or canonical GET yet: this is the same native-source wrapper.
		assert.equal(source()[1]?.querySelector("strong"), null);
		assert.equal(readSourceText(source()).text, "a **bold\nnext **emphasis");
	} finally {
		await fixture?.close();
		// The fixture unmount detaches the consume; unblock the synthetic reader.
		try { writer.close(); } catch { /* already cancelled by the reader */ }
		if (savedObserver) Object.defineProperty(globalThis, "ResizeObserver", savedObserver); else Reflect.deleteProperty(globalThis, "ResizeObserver");
	}
});

test("reasoning outside main Chat keeps its existing streaming activity", async () => {
	const fixture = await mountPluginChrome({ activate() {} }, <Reasoning isStreaming><ReasoningTrigger /><ReasoningContent>Synthetic auxiliary reasoning</ReasoningContent></Reasoning>);
	try {
		assert.equal(fixture.document.querySelectorAll('[data-testid="braille-spinner"][aria-label="Thinking"]').length, 1);
		assert.match(fixture.document.body.textContent!, /Thinking\.\.\./);
	} finally { await fixture.close(); }
});
