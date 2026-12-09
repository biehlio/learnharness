import React, { act } from "react";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createAssistantMessageEventStream, createFauxCore, fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import type { PiEngine } from "../src/agent/models.ts";

// Resolve the real server/store modules only after selecting a disposable profile.
const scratch = mkdtempSync(path.join(tmpdir(), "lh-chat-activity-"));
const savedEnv = process.env;
process.env = { NODE_ENV: "test", PATH: savedEnv.PATH, HOME: scratch, LH_DATA_DIR: path.join(scratch, "data"), LH_AUTH_FILE: path.join(scratch, "auth.json"), OPENROUTER_API_KEY: "scripted-only" };
writeFileSync(process.env.LH_AUTH_FILE!, "{}");
(globalThis as Record<string, unknown>).React = React;
const { Chat } = await import("../components/chat.tsx");
const { mountPluginChrome } = await import("./helpers/plugin-chrome.tsx");
const { handleChatRequest } = await import("../src/server/chat-handler.ts");
const { createTeacherAgent, createPracticeAgent } = await import("../src/agent/teacher-agent.ts");
const { runningTurn, settledTurnResponse } = await import("../src/server/turn-runs.ts");
const { chatStore } = await import("../src/store/chats.ts");
after(() => { process.env = savedEnv; rmSync(scratch, { recursive: true, force: true }); });

async function until(condition: () => boolean, label: string) {
	for (let n = 0; n < 100; n++) {
		if (condition()) return;
		await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
	}
	assert.fail(`Timed out: ${label}`);
}

for (const kind of ["teach", "practice"] as const) {
	for (const { outcome, reattach } of [{ outcome: "question", reattach: false }, { outcome: "failure", reattach: false }, { outcome: "question", reattach: true }] as const) {
		test(`${kind === "teach" ? "Learn" : "Practice"} keeps visible activity through a delayed ${reattach ? "reattached" : "submitted"} turn ending in ${outcome}`, async () => {
			const chat = chatStore.createChat("Activity fixture", kind === "practice" ? kind : undefined);
			const model = { provider: "openrouter", id: "z-ai/glm-5.3-flash" };
			chatStore.saveSettings(chat.id, { model });
			chatStore.saveTree(chat.id, { nodes: [{ id: "planet-order", title: "Planet order" }], edges: [], version: 1 });
			const provider = createAssistantMessageEventStream();
			let requests = 0;
			const engine: PiEngine = { model: createFauxCore({}).getModel(), streamFn: () => { requests++; return provider; } };
			const factory: Parameters<typeof handleChatRequest>[1] = opts => kind === "practice"
				? createPracticeAgent({ chatId: chat.id, chatStore }, { engine, messages: opts.messages })
				: createTeacherAgent(undefined, { engine, messages: opts.messages });
			let submitted = false;
			const admission = Promise.withResolvers<void>();
			const canonical = Promise.withResolvers<Response>();
			let holdCanonical = false;
			let reconciling = false;
			let fixture: Awaited<ReturnType<typeof mountPluginChrome>> | undefined;
			const savedObserver = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver");
			Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
			try {
				if (reattach) {
					const ack = await handleChatRequest(new Request("http://fixture/api/chat", { method: "POST", body: JSON.stringify({ chatId: chat.id, input: { type: "text", text: "Explain planet order" } }) }), factory);
					assert.equal(ack.status, 200);
				}
				fixture = await mountPluginChrome({ activate() {} }, <Chat chatId={chat.id} kind={kind} title="Activity fixture" initialMessages={chatStore.getChat(chat.id)!.messages} initiallyInFlight={reattach} initialConfigured />, {
					pathname: `/chat/${chat.id}`,
					prepareDom(dom) {
						const prototype = dom.window.HTMLElement.prototype;
						const values = new Map<string, string>();
						Object.defineProperty(dom.window, "location", { configurable: true, value: new URL(`http://fixture/chat/${chat.id}`) });
						Object.defineProperty(dom.window, "localStorage", { configurable: true, value: { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) } });
						Object.defineProperty(prototype, "getAnimations", { configurable: true, value: () => [] });
						// Reading-position updates can fold/reopen the dock while the
						// scripted question arrives. linkedom has no Web Animations API.
						Object.defineProperty(prototype, "animate", { configurable: true, value: () => ({ cancel() {}, finished: Promise.resolve() }) });
						Object.defineProperty(prototype, "offsetWidth", { configurable: true, get() { return this.clientWidth; } });
					},
					fetch: async (input, init) => {
						const url = String(input);
						if (url === "/api/models") return Response.json({ providers: [{ id: "openrouter", keyPresent: true }], models: [{ ...model, name: "Scripted", input: ["text"], supportedLevels: ["off"], cost: null, contextWindow: 8192, maxTokens: 1024 }], slots: { strong: { model }, cheap: { model }, vision: { model } }, defaults: { model }, rolePins: {} });
						if (url === "/api/settings") return Response.json({});
						if (url === `/api/chats/${chat.id}`) {
							if (holdCanonical) { reconciling = true; return canonical.promise; }
							return Response.json(chatStore.getChat(chat.id));
						}
						if (url === `/api/chats/${chat.id}/side-chats`) return Response.json({ threads: [] });
						if (url === `/api/jobs?chatId=${chat.id}`) return Response.json({ jobs: [], turnInFlight: !!runningTurn(chat.id) });
						if (url === "/api/chat") {
							submitted = true;
							await admission.promise;
							return handleChatRequest(new Request("http://fixture/api/chat", init), factory);
						}
						if (url === `/api/chats/${chat.id}/stream`) return runningTurn(chat.id) ? new Response(runningTurn(chat.id)!.subscribe()) : settledTurnResponse();
						assert.fail(`Unexpected fixture request: ${url}`);
					},
				});
				const { document } = fixture;
				const observations: Array<{ interval: string; activityVisible: boolean; aboveComposer: boolean }> = [];
				const observeActivity = (interval: string) => {
					const shell = document.querySelector("[data-attachment-composer]");
					assert.ok(shell, "the dock is mounted");
					const row = shell.previousElementSibling;
					observations.push({ interval, activityVisible: !!document.querySelector('[role="status"][aria-label="Thinking"]'), aboveComposer: !!row?.querySelector('[role="status"][aria-label="Thinking"]') });
					for (let el: Element | null = row; el; el = el.parentElement) {
						assert.equal(el.hasAttribute("hidden"), false, `${interval}: no hidden ancestor`);
						assert.notEqual(el.getAttribute("aria-hidden"), "true", `${interval}: not hidden from accessibility`);
					}
				};
				if (reattach) observeActivity("reattached server-owned work before content");
				else {
					const editor = document.querySelector<HTMLElement>("[data-file-path-input]")!;
					await act(async () => { editor.replaceChildren(document.createTextNode("Explain planet order")); editor.dispatchEvent(new window.Event("input", { bubbles: true })); });
					await act(async () => { editor.closest("form")!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); });
					await until(() => submitted, `submission: ${document.body.textContent}`);
					observeActivity("submitted before HTTP admission");
					await act(async () => { admission.resolve(); });
				}
				await until(() => requests === 1, "scripted provider request");
				observeActivity("protocol events before any provider content");
				const partial = fauxAssistantMessage([]);
				await act(async () => { provider.push({ type: "start", partial }); });
				observeActivity("empty assistant start during silent generation");
				const text = fauxText("");
				partial.content.push(text);
				await act(async () => { provider.push({ type: "text_start", contentIndex: 0, partial }); });
				text.text = "Mercury is nearest the Sun.";
				await act(async () => { provider.push({ type: "text_delta", contentIndex: 0, delta: text.text, partial }); });
				await until(() => document.body.textContent?.includes("Mercury is nearest the Sun.") ?? false, "visible streamed text");
				observeActivity("streaming prose");
				await act(async () => { provider.push({ type: "text_end", contentIndex: 0, content: "Mercury is nearest the Sun.", partial }); });
				observeActivity("silent text-to-question preparation gap");
				const call = kind === "teach"
					? fauxToolCall("quiz", { question: "Which planet is nearest the Sun?", options: [{ label: "Mercury" }, { label: "Venus" }], correctAnswer: "Mercury", explanation: "Mercury is innermost.", type: "check", nodeId: "planet-order" }, { id: "question" })
					: fauxToolCall("problem", { statement: "Name the nearest planet to the Sun.", mode: "recall", target: ["planet-order"], modelSolution: "Mercury." }, { id: "problem" });
				partial.content.push(call);
				await act(async () => { provider.push({ type: "toolcall_start", contentIndex: 1, partial }); });
				observeActivity("question tool preparation");
				holdCanonical = true;
				await act(async () => {
					if (outcome === "failure") provider.push({ type: "error", reason: "error", error: fauxAssistantMessage("", { stopReason: "error", errorMessage: "Scripted provider failure" }) });
					else {
						provider.push({ type: "toolcall_end", contentIndex: 1, toolCall: call, partial });
						provider.push({ type: "done", reason: "toolUse", message: { ...partial, stopReason: "toolUse" } });
					}
					provider.end();
				});
				await until(() => reconciling, "canonical settlement read");
				observeActivity("canonical reconciliation after server work ends");
				await act(async () => {
					holdCanonical = false;
					canonical.resolve(outcome === "failure" ? new Response("Sync failure", { status: 503 }) : Response.json(chatStore.getChat(chat.id)));
				});
				await until(() => !runningTurn(chat.id) && !document.querySelector('[data-dock-viewport] [role="status"][aria-label="Thinking"]'), "turn settlement");
				assert.equal(document.querySelector('[data-dock-viewport] [role="status"][aria-label="Thinking"]'), null, "settlement or failure no longer claims AI work");
				assert.match(document.body.textContent ?? "", outcome === "failure" ? /Scripted provider failure/ : kind === "teach" ? /Which planet is nearest the Sun\?/ : /Name the nearest planet to the Sun\./);
				if (outcome === "failure") assert.match(document.body.textContent ?? "", /Could not sync the saved session/);
				assert.equal(requests, 1, "presenting a question must not change pacing");
				assert.deepEqual(observations.filter(observation => !observation.activityVisible), [], "AI activity must remain visible, including silent streaming gaps");
				assert.deepEqual(observations.filter(observation => !observation.aboveComposer), [], "activity must sit immediately above the composer");
			} finally {
				admission.resolve();
				canonical.resolve(Response.json(chatStore.getChat(chat.id)));
				provider.end(fauxAssistantMessage("Stopped fixture"));
				await fixture?.close();
				if (savedObserver) Object.defineProperty(globalThis, "ResizeObserver", savedObserver); else Reflect.deleteProperty(globalThis, "ResizeObserver");
			}
		});
	}
}
