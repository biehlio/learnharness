import React, { act } from "react";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createFauxCore, fauxAssistantMessage, fauxToolCall, fauxText, type FauxResponseStep } from "@earendil-works/pi-ai";
import type { PiEngine } from "../src/agent/models.ts";
import type { AgentBuildOptions } from "../src/agent/teacher-agent.ts";

const scratch = mkdtempSync(path.join(tmpdir(), "lh-learn-outcome-"));
const savedEnv = process.env;
process.env = { NODE_ENV: "test", PATH: savedEnv.PATH, HOME: scratch, LH_DATA_DIR: path.join(scratch, "data"), LH_AUTH_FILE: path.join(scratch, "auth.json"), OPENROUTER_API_KEY: "scripted-only" };
writeFileSync(process.env.LH_AUTH_FILE!, "{}");
(globalThis as Record<string, unknown>).React = React;
const { Chat } = await import("../components/chat.tsx");
const { SessionModel } = await import("../components/session-core.ts");
const { mountPluginChrome } = await import("./helpers/plugin-chrome.tsx");
const { handleChatRequest } = await import("../src/server/chat-handler.ts");
const { createTeacherAgent, createPracticeAgent } = await import("../src/agent/teacher-agent.ts");
const { runningTurn, settledTurnResponse } = await import("../src/server/turn-runs.ts");
const { chatStore } = await import("../src/store/chats.ts");
const { jobStore } = await import("../src/store/jobs.ts");
const { buildAnswer, normalizeOptions, resolveCorrect } = await import("../src/core/question-core.ts");
after(() => { process.env = savedEnv; rmSync(scratch, { recursive: true, force: true }); });

const quiz = { question: "Which planet is nearest the Sun?", options: [{ label: "Mercury" }, { label: "Venus" }], correctAnswer: "Mercury", explanation: "Mercury is innermost.", type: "check", nodeId: "planet-order" };
const outcome = (value: string) => fauxToolCall("response_outcome", { outcome: value });
const model = { provider: "openrouter", id: "z-ai/glm-5.3-flash" };

function lesson(steps: FauxResponseStep[], kind?: "practice", pluginContributions?: AgentBuildOptions["pluginContributions"]) {
	const chat = chatStore.createChat("Outcome fixture", kind);
	chatStore.saveSettings(chat.id, { model });
	if (kind !== "practice") chatStore.saveMessages(chat.id, [
		{ ...fauxAssistantMessage([fauxToolCall("probe_done", {}, { id: "probe-done" })], { stopReason: "toolUse" }), id: "probe-response" },
		{ id: "probe-result", role: "toolResult", toolCallId: "probe-done", toolName: "probe_done", content: [], details: { ok: true }, isError: false, timestamp: Date.now() },
	]);
	chatStore.saveTree(chat.id, { nodes: [{ id: "planet-order", title: "Planet order" }], edges: [], version: 1 });
	const faux = createFauxCore({});
	let requests = 0;
	faux.setResponses(steps.map(step => async (...args) => { requests++; return typeof step === "function" ? step(...args) : step; }));
	const engine: PiEngine = { model: faux.getModel(), streamFn: faux.streamSimple };
	const factory: Parameters<typeof handleChatRequest>[1] = opts => kind === "practice"
		? createPracticeAgent({ chatId: chat.id, chatStore }, { engine, messages: opts.messages })
		: createTeacherAgent({ chatId: chat.id, chatStore, jobStore, spawn() {} }, { engine, messages: opts.messages, chatId: chat.id, pluginContributions });
	const fetch: typeof globalThis.fetch = async (input, init) => {
		const url = String(input);
		if (url === "/api/models") return Response.json({ providers: [{ id: "openrouter", keyPresent: true }], models: [{ ...model, name: "Scripted", input: ["text"], supportedLevels: ["off"], cost: null, contextWindow: 8192, maxTokens: 1024 }], slots: { strong: { model }, cheap: { model }, vision: { model } }, defaults: { model }, rolePins: {} });
		if (url === "/api/settings") return Response.json({});
		if (url === `/api/chats/${chat.id}`) return Response.json(chatStore.getChat(chat.id));
		if (url === `/api/chats/${chat.id}/side-chats`) return Response.json({ threads: [] });
		if (url === `/api/jobs?chatId=${chat.id}`) return Response.json({ jobs: [], turnInFlight: !!runningTurn(chat.id) });
		if (url === "/api/chat") return handleChatRequest(new Request("http://fixture/api/chat", init), factory);
		if (url === `/api/chats/${chat.id}/stream`) return runningTurn(chat.id) ? new Response(runningTurn(chat.id)!.subscribe()) : settledTurnResponse();
		assert.fail(`Unexpected fixture request: ${url}`);
	};
	const session = () => new SessionModel({ chatId: chat.id, initialMessages: chatStore.getChat(chat.id)!.messages, fetch });
	return { chat, fetch, session, requests: () => requests };
}

async function mount(fixture: ReturnType<typeof lesson>, props: { initialError?: string; initiallyCompacting?: boolean } = {}) {
	const observers = ["ResizeObserver", "IntersectionObserver"] as const;
	const savedObservers = observers.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
	Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} }, IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} } });
	const mounted = await mountPluginChrome({ activate() {} }, <Chat chatId={fixture.chat.id} kind={fixture.chat.kind === "practice" ? "practice" : "teach"} title="Outcome fixture" initialMessages={chatStore.getChat(fixture.chat.id)!.messages} initialConfigured {...props} />, {
		pathname: `/chat/${fixture.chat.id}`, fetch: fixture.fetch,
		prepareDom(dom) {
			const values = new Map<string, string>();
			Object.defineProperty(dom.window, "location", { configurable: true, value: new URL(`http://fixture/chat/${fixture.chat.id}`) });
			Object.defineProperty(dom.window, "localStorage", { configurable: true, value: { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) } });
			Object.defineProperty(dom.window.HTMLElement.prototype, "getAnimations", { configurable: true, value: () => [] });
			Object.defineProperty(dom.window.HTMLElement.prototype, "animate", { configurable: true, value: () => ({ cancel() {}, finished: Promise.resolve() }) });
			Object.defineProperty(dom.window.HTMLElement.prototype, "offsetWidth", { configurable: true, get() { return this.clientWidth; } });
		},
	});
	return { ...mounted, async close() { await mounted.close(); for (const [key, descriptor] of savedObservers) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); } } };
}

function continueButton(document: Document) { return [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.trim() === "Continue"); }
async function until(condition: () => boolean, label: string) {
	for (let n = 0; n < 100; n++) { if (condition()) return; await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); }); }
	assert.fail(`Timed out: ${label}`);
}
async function answerQuestion(fixture: ReturnType<typeof lesson>) {
	const session = fixture.session();
	assert.equal(await session.send({ type: "text", text: "Teach planet order" }), true);
	const options = normalizeOptions(quiz.options);
	const answer = buildAnswer({ id: "question", kind: "quiz", question: quiz.question, mode: "single-select", options, correctIndices: resolveCorrect(quiz.correctAnswer, options).indices, explanation: quiz.explanation, createdAt: new Date().toISOString() }, { values: ["Mercury"] });
	assert.equal(await session.send({ type: "answer", toolCallId: "question", answer }), true);
	assert.equal(session.getState().error, null);
	return session;
}

test("structural replay: an answered check can settle on feedback-only prose with no owed tool turn", async () => {
	// This deterministic shape is not evidence of the historical incident's root cause.
	const fixture = lesson([fauxAssistantMessage([fauxToolCall("quiz", quiz, { id: "question" })], { stopReason: "toolUse" }), fauxAssistantMessage("Right — Mercury is innermost.")]);
	const session = await answerQuestion(fixture);
	assert.equal(session.getState().status, "ready");
	assert.equal(SessionModel.needsContinuation(session.getState().nativeMessages), false);
	assert.equal(fixture.requests(), 2);
	const rendered = await mount(fixture);
	try { assert.match(rendered.document.body.textContent ?? "", /Right — Mercury is innermost/); assert.equal(fixture.requests(), 2); }
	finally { await rendered.close(); }
});

test("continuable feedback survives reload and visible Continue requests exactly one next teaching step", async () => {
	const fixture = lesson([
		fauxAssistantMessage([fauxToolCall("quiz", quiz, { id: "question" })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Right — Mercury is innermost."), outcome("continue")], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Venus is next."), outcome("await-input")], { stopReason: "toolUse" }),
	]);
	await answerQuestion(fixture);
	assert.equal(fixture.requests(), 2, "metadata must end the response without a third model call");
	const rendered = await mount(fixture);
	try {
		const button = continueButton(rendered.document);
		assert.ok(button, "settled feedback needs a visible Continue action");
		const statusRow = rendered.document.querySelector("[data-attachment-composer]")!.previousElementSibling;
		assert.ok(statusRow?.contains(button), "Continue is immediately above the composer");
		for (let element: Element | null = button; element; element = element.parentElement) {
			assert.equal(element.hasAttribute("hidden"), false);
			assert.notEqual(element.getAttribute("aria-hidden"), "true");
		}
		assert.doesNotMatch(rendered.document.body.textContent ?? "", /response_outcome|Response outcome:/, "metadata is not learner-facing transcript prose");
		assert.equal(fixture.requests(), 2, "reload must not advance");
		await act(async () => { button.click(); button.click(); });
		await until(() => rendered.document.body.textContent?.includes("Venus is next.") === true && !continueButton(rendered.document), "next step settles awaiting input");
		assert.equal(fixture.requests(), 3);
	} finally { await rendered.close(); }
});

for (const historical of ["missing", "invalid", "missing acknowledgment"] as const) {
	test(`${historical} outcome uses visible manual fallback without automatic generation`, async () => {
		const fixture = lesson([fauxAssistantMessage("Feedback only."), fauxAssistantMessage([fauxText("Next step."), outcome("await-input")], { stopReason: "toolUse" })]);
		await fixture.session().send({ type: "text", text: "Explain" });
		if (historical !== "missing") {
			const record = chatStore.getChat(fixture.chat.id)!;
			const response = record.messages.findLast(message => message.role === "assistant")!;
			assert.equal(response.role, "assistant");
			if (response.role === "assistant") response.content.push(fauxToolCall("response_outcome", { outcome: "not-an-outcome" }, { id: "legacy-outcome" }));
			if (historical === "invalid") record.messages.push({ id: "legacy-result", role: "toolResult", toolCallId: "legacy-outcome", toolName: "response_outcome", content: [], details: { outcome: "not-an-outcome" }, isError: false, timestamp: Date.now() });
			chatStore.saveMessages(fixture.chat.id, record.messages);
		}
		const rendered = await mount(fixture);
		try {
			assert.match(rendered.document.body.textContent ?? "", /Continue when ready/);
			const button = continueButton(rendered.document);
			assert.ok(button);
			assert.equal(fixture.requests(), 1);
			await rendered.click(button);
			await until(() => rendered.document.body.textContent?.includes("Next step.") === true && !continueButton(rendered.document), "manual historical continuation");
			assert.equal(fixture.requests(), 2);
		} finally { await rendered.close(); }
	});
}

test("a retained settlement error prevents a stale Continue request from starting work", async () => {
	const fixture = lesson([fauxAssistantMessage([fauxText("Feedback."), outcome("continue")], { stopReason: "toolUse" })]);
	await fixture.session().send({ type: "text", text: "Explain" });
	const responseId = chatStore.getChat(fixture.chat.id)!.messages.findLast(message => message.role === "assistant")!.id;
	const { rememberTurnFailure } = await import("../src/server/turn-runs.ts");
	rememberTurnFailure(fixture.chat.id, "The saved session could not be updated.");
	const response = await fixture.fetch("/api/chat", { method: "POST", body: JSON.stringify({ chatId: fixture.chat.id, input: { type: "learn-continue", responseId } }) });
	assert.equal(response.status, 400);
	assert.equal(fixture.requests(), 1);
});

async function sendEditor(rendered: Awaited<ReturnType<typeof mount>>, text: string) {
	const editor = rendered.document.querySelector<HTMLElement>("[data-file-path-input]")!;
	assert.ok(editor, "conversation remains usable");
	await act(async () => { editor.replaceChildren(rendered.document.createTextNode(text)); editor.dispatchEvent(new window.Event("input", { bubbles: true })); });
	await act(async () => { editor.closest("form")!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); });
}

for (const value of ["await-input", "complete"] as const) {
	test(`${value} persists a stop, refuses bypass, and a learner message can reopen teaching`, async () => {
		const fixture = lesson([
			fauxAssistantMessage([fauxText("Your choice."), outcome(value)], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("Teaching resumes."), outcome("continue")], { stopReason: "toolUse" }),
		]);
		await fixture.session().send({ type: "text", text: "Explain" });
		const responseId = chatStore.getChat(fixture.chat.id)!.messages.findLast(message => message.role === "assistant")!.id;
		const bypass = await fixture.fetch("/api/chat", { method: "POST", body: JSON.stringify({ chatId: fixture.chat.id, input: { type: "learn-continue", responseId } }) });
		assert.equal(bypass.status, 400);
		const rendered = await mount(fixture);
		try {
			assert.equal(continueButton(rendered.document), undefined);
			assert.equal(fixture.requests(), 1);
			await sendEditor(rendered, "Please explain a follow-up");
			await until(() => !!continueButton(rendered.document), "new response after learner follow-up");
			assert.match(rendered.document.body.textContent ?? "", /Teaching resumes/);
			assert.equal(fixture.requests(), 2);
		} finally { await rendered.close(); }
	});
}

for (const tool of ["quiz", "ask_user_question"] as const) {
	test(`${tool === "quiz" ? "pending collapsed quiz" : "pending explicit decision"} overrides continue and preserves answer recovery`, async () => {
		const fixture = lesson([
			fauxAssistantMessage([fauxText("Read this before answering."), outcome("continue"), fauxToolCall(tool, tool === "quiz" ? quiz : { question: "Accept this direction?", options: [{ label: "Yes" }, { label: "Change it" }] }, { id: "question" })], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("Answer received."), outcome("await-input")], { stopReason: "toolUse" }),
		]);
		await fixture.session().send({ type: "text", text: "Explain" });
		const record = chatStore.getChat(fixture.chat.id)!;
		const responseId = record.messages.findLast(message => message.role === "assistant")!.id;
		const bypass = await fixture.fetch("/api/chat", { method: "POST", body: JSON.stringify({ chatId: fixture.chat.id, input: { type: "learn-continue", responseId } }) });
		assert.equal(bypass.status, 400);
		const rendered = await mount(fixture);
		try {
			assert.equal(continueButton(rendered.document), undefined);
			const expand = [...rendered.document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.includes("Check your understanding"));
			if (tool === "quiz") {
				assert.ok(expand, `check starts collapsed, not absent: ${rendered.document.body.textContent}`);
				await rendered.click(expand);
			} else assert.match(rendered.document.body.textContent ?? "", /Accept this direction/);
			assert.equal(continueButton(rendered.document), undefined, "expansion cannot change question authority");
			assert.equal(fixture.requests(), 1);
		} finally { await rendered.close(); }
		// Simulate the already-durable answer after a disconnect: the owed
		// recovery must still run even though the same batch has outcome metadata.
		const { newAnswerResult } = await import("../src/core/native-messages.ts");
		const options = normalizeOptions(tool === "quiz" ? quiz.options : [{ label: "Yes" }, { label: "Change it" }]);
		const answer = buildAnswer({ id: "question", kind: tool === "quiz" ? "quiz" : "ask", question: tool === "quiz" ? quiz.question : "Accept this direction?", mode: "single-select", options, correctIndices: tool === "quiz" ? resolveCorrect(quiz.correctAnswer, options).indices : [], createdAt: new Date().toISOString() }, { values: [options[0]!.value] });
		chatStore.saveMessages(fixture.chat.id, [...record.messages, newAnswerResult("question", tool, answer)]);
		const recovery = fixture.session();
		assert.equal(SessionModel.needsContinuation(recovery.getState().nativeMessages), true);
		await recovery.continueIfOwed(recovery.getState().nativeMessages);
		assert.equal(fixture.requests(), 2, "one answer reaction, not a metadata repair turn");
		assert.equal(SessionModel.needsContinuation(recovery.getState().nativeMessages), false);
	});
}

test("stale outcomes and stale clicks cannot authorize a newer response", async () => {
	const fixture = lesson([
		fauxAssistantMessage([fauxText("First step."), outcome("continue")], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("A decision is needed."), outcome("await-input")], { stopReason: "toolUse" }),
	]);
	const session = fixture.session();
	await session.send({ type: "text", text: "Explain" });
	const responseId = chatStore.getChat(fixture.chat.id)!.messages.findLast(message => message.role === "assistant")!.id;
	await session.send({ type: "text", text: "Change direction" });
	assert.equal(await session.send({ type: "learn-continue", responseId }), false);
	const bypass = await fixture.fetch("/api/chat", { method: "POST", body: JSON.stringify({ chatId: fixture.chat.id, input: { type: "learn-continue", responseId } }) });
	assert.equal(bypass.status, 400);
	const rendered = await mount(fixture);
	try { assert.equal(continueButton(rendered.document), undefined); assert.equal(fixture.requests(), 2); }
	finally { await rendered.close(); }
});

test("initial planning waits for confirmation, including historical missing outcomes", async () => {
	const fixture = lesson([
		(context) => {
			assert.match(JSON.stringify(context.messages.filter(message => message.role === "system")), /ask_user_question.*before teaching begins/);
			assert.match(JSON.stringify(context.messages.filter(message => message.role === "system")), /response_outcome/);
			return fauxAssistantMessage([fauxText("Here is the approach."), fauxToolCall("plan_init", { mermaid: "graph TD\nplanet-order[Planet order]" }), fauxToolCall("ask_user_question", { question: "Shall we use this plan?" }, { id: "plan-confirm" }), outcome("await-input")], { stopReason: "toolUse" });
		},
		fauxAssistantMessage([fauxText("The agreed first step."), outcome("continue")], { stopReason: "toolUse" }),
	]);
	const planning = fixture.session();
	await planning.send({ type: "text", text: "Plan the lesson" });
	assert.equal(planning.getState().error, null);
	assert.ok(chatStore.getChat(fixture.chat.id)!.messages.some(message => message.role === "toolResult" && message.toolName === "plan_init" && (message.details as { ok?: boolean })?.ok));
	assert.equal(fixture.requests(), 1, "plan plus outcome does not request a closing turn");
	let rendered = await mount(fixture);
	try { assert.equal(continueButton(rendered.document), undefined); }
	finally { await rendered.close(); }
	const record = chatStore.getChat(fixture.chat.id)!;
	assert.ok(record.tree, "saving the plan is not confirmation");
	// Historical plan presentation had only prose + a saved plan, no
	// structured question/outcome. Keep waiting until a new learner message.
	const historical = record.messages.filter(message => message.role !== "toolResult" || message.toolName !== "response_outcome").map(message => message.role === "assistant" ? { ...message, content: message.content.filter(block => block.type !== "toolCall" || !["ask_user_question", "response_outcome"].includes(block.name)) } : message);
	chatStore.saveMessages(fixture.chat.id, historical);
	rendered = await mount(fixture);
	try {
		assert.equal(continueButton(rendered.document), undefined);
		assert.equal(fixture.requests(), 1);
		await sendEditor(rendered, "Yes, use this plan");
		await until(() => !!continueButton(rendered.document), "learner reply permits the new teaching response");
		assert.match(rendered.document.body.textContent ?? "", /The agreed first step/);
		assert.equal(fixture.requests(), 2);
	}
	finally { await rendered.close(); }
});

for (const stopReason of ["pending", "deferred"] as const) {
	test(`a saved ${stopReason} response is not finished feedback`, async () => {
		const fixture = lesson([]);
		const record = chatStore.getChat(fixture.chat.id)!;
		chatStore.saveMessages(fixture.chat.id, [...record.messages, { ...fauxAssistantMessage("Partial feedback", { stopReason }), id: "unfinished-response" }]);
		const rendered = await mount(fixture);
		try { assert.equal(!!continueButton(rendered.document), false, "unfinished response cannot offer Continue"); assert.equal(fixture.requests(), 0); }
		finally { await rendered.close(); }
	});
}

test("unresolved plugin questions, including unreadable saved occurrences, override outcome permission", async () => {
	const { Type } = await import("typebox");
	const { preparePluginQuestionType } = await import("../src/core/plugin-questions.ts");
	const { pendingPluginQuestionOf } = await import("../src/core/native-messages.ts");
	const definition = preparePluginQuestionType({ id: "code", label: "Code answer", contractVersion: 1, showThinking: false, questionSchema: Type.Object({}), answerSchema: Type.String(), probe: { toolName: "plugin_code", description: "Pose a code question." } });
	const fixture = lesson([fauxAssistantMessage([fauxText("Consider this code."), fauxToolCall("plugin_code", { question: "Write a value.", payload: {} }), outcome("continue")], { stopReason: "toolUse" })], undefined,
		() => ({ instructions: [], tools: [], questionTypes: [{ pluginId: "fixture", definition, variant: "probe", signal: new AbortController().signal, requireActive() {} }] }));
	const session = fixture.session();
	await session.send({ type: "text", text: "Explain" });
	assert.equal(session.getState().error, null);
	const record = chatStore.getChat(fixture.chat.id)!;
	assert.ok(pendingPluginQuestionOf(record.messages));
	for (const unreadable of [false, true]) {
		if (unreadable) chatStore.saveMessages(fixture.chat.id, record.messages.map(message => message.role === "assistant" && message.lhQuestions ? { ...message, lhQuestions: null } as unknown as typeof message : message));
		const rendered = await mount(fixture);
		try { assert.equal(!!continueButton(rendered.document), false); assert.equal(fixture.requests(), 1); }
		finally { await rendered.close(); }
		const bypass = await fixture.fetch("/api/chat", { method: "POST", body: JSON.stringify({ chatId: fixture.chat.id, input: { type: "learn-continue", responseId: record.messages.findLast(message => message.role === "assistant")!.id } }) });
		assert.equal(bypass.status, 400);
	}
});

for (const failedSync of [false, true]) {
	test(`Continue is absent during work and ${failedSync ? "failed" : "pending"} canonical reconciliation`, async () => {
		const next = Promise.withResolvers<ReturnType<typeof fauxAssistantMessage>>();
		const fixture = lesson([
			fauxAssistantMessage([fauxText("Read the feedback."), outcome("continue")], { stopReason: "toolUse" }),
			async () => next.promise,
		]);
		await fixture.session().send({ type: "text", text: "Explain" });
		const canonical = Promise.withResolvers<Response>();
		const fetchFixtureRequest = fixture.fetch;
		let holdCanonical = false, syncing = false;
		fixture.fetch = async (input, init) => {
			if (holdCanonical && String(input) === `/api/chats/${fixture.chat.id}`) { syncing = true; return canonical.promise; }
			return fetchFixtureRequest(input, init);
		};
		const rendered = await mount(fixture);
		try {
			const button = continueButton(rendered.document)!;
			assert.ok(button);
			await act(async () => { button.click(); button.click(); });
			await until(() => fixture.requests() === 2, "one admitted Continue request");
			assert.equal(!!continueButton(rendered.document), false);
			assert.ok(rendered.document.querySelector('[role="status"][aria-label="Thinking"]'));
			holdCanonical = true;
			await act(async () => { next.resolve(fauxAssistantMessage([fauxText("New feedback."), outcome("continue")], { stopReason: "toolUse" })); });
			await until(() => syncing, "terminal reconciliation");
			assert.equal(!!continueButton(rendered.document), false);
			await act(async () => { holdCanonical = false; canonical.resolve(failedSync ? new Response("Unavailable", { status: 503 }) : Response.json(chatStore.getChat(fixture.chat.id))); });
			await until(() => failedSync ? !!rendered.document.querySelector('[role="alert"]') : !!continueButton(rendered.document), "settled controls");
			assert.equal(!!continueButton(rendered.document), !failedSync);
			assert.equal(fixture.requests(), 2, "settlement never advances again automatically");
		} finally { next.resolve(fauxAssistantMessage("Stopped")); canonical.resolve(Response.json(chatStore.getChat(fixture.chat.id))); await rendered.close(); }
	});
}

for (const gate of ["provider error", "retained error", "compaction"] as const) {
	test(`${gate} overrides otherwise continuable feedback`, async () => {
		const fixture = lesson([gate === "provider error" ? fauxAssistantMessage("Partial feedback", { stopReason: "error", errorMessage: "Scripted failure" }) : fauxAssistantMessage([fauxText("Feedback"), outcome("continue")], { stopReason: "toolUse" })]);
		await fixture.session().send({ type: "text", text: "Explain" });
		const rendered = await mount(fixture, { ...(gate === "retained error" ? { initialError: "Saved session failed" } : {}), ...(gate === "compaction" ? { initiallyCompacting: true } : {}) });
		try { assert.equal(!!continueButton(rendered.document), false); assert.equal(fixture.requests(), 1); }
		finally { await rendered.close(); }
	});
}

test("Practice keeps its existing between-problems Next control, never Learn Continue", async () => {
	const practice = lesson([
		fauxAssistantMessage([fauxToolCall("problem", { statement: "Name the nearest planet.", mode: "recall", target: [], modelSolution: "Mercury." }, { id: "problem" })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxToolCall("conclude", { outcome: "solved", verdict: "Correct.", rung: null, missClass: null, retest: false })], { stopReason: "toolUse" }),
		fauxAssistantMessage("Waiting for the learner's go-ahead."),
	], "practice");
	const session = practice.session();
	await session.send({ type: "text", text: "Practice planet order" });
	await session.send({ type: "thinking", problemCallId: "problem", text: "Mercury" });
	assert.equal(session.getState().error, null);
	const rendered = await mount(practice);
	try {
		assert.equal(!!continueButton(rendered.document), false);
		assert.match(rendered.document.body.textContent ?? "", /Next/);
		assert.equal(practice.requests(), 3, "conclude retains the existing closing response");
	} finally { await rendered.close(); }
});

test("concurrent clients cannot spend the same response permission twice", async () => {
	const next = Promise.withResolvers<ReturnType<typeof fauxAssistantMessage>>();
	const fixture = lesson([fauxAssistantMessage([fauxText("Feedback"), outcome("continue")], { stopReason: "toolUse" }), async () => next.promise]);
	await fixture.session().send({ type: "text", text: "Explain" });
	const responseId = chatStore.getChat(fixture.chat.id)!.messages.findLast(message => message.role === "assistant")!.id;
	const submit = () => fixture.fetch("/api/chat", { method: "POST", body: JSON.stringify({ chatId: fixture.chat.id, input: { type: "learn-continue", responseId } }) });
	try {
		const responses = await Promise.all([submit(), submit()]);
		assert.equal(responses.filter(response => response.status === 200).length, 1);
		assert.ok(responses.some(response => [400, 409].includes(response.status)));
		await until(() => fixture.requests() === 2, "one cross-client continuation");
	} finally {
		next.resolve(fauxAssistantMessage([fauxText("Next feedback"), outcome("continue")], { stopReason: "toolUse" }));
		await fixture.session().resumeStream();
	}
	assert.equal(fixture.requests(), 2);
	assert.equal((await submit()).status, 400, "a replay after settlement cannot spend the newer response's permission");
});

for (const plugin of [false, true]) {
	test(`${plugin ? "plugin" : "builtin"} teaching before a plan rewrite does not turn it into initial confirmation`, async () => {
		const { Type } = await import("typebox");
		const { preparePluginQuestionType } = await import("../src/core/plugin-questions.ts");
		const { pendingPluginQuestionOf, newAnswerResult } = await import("../src/core/native-messages.ts");
		const { preparePluginQuestionAnswer } = await import("../src/server/plugin-questions.ts");
		const definition = preparePluginQuestionType({ id: "code", label: "Code", contractVersion: 1, showThinking: false, questionSchema: Type.Object({}), answerSchema: Type.String(), teach: { toolName: "plugin_code", description: "Pose a code check." } });
		const fixture = lesson([
			fauxAssistantMessage([fauxText("First teaching step"), fauxToolCall(plugin ? "plugin_code" : "quiz", plugin ? { question: "Write a value.", payload: {}, nodeId: "planet-order", type: "check" } : quiz, { id: "question" }), outcome("await-input")], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("Adjusted map; next step is ready."), fauxToolCall("plan_init", { mermaid: "graph TD\nplanet-order[Planet order]" }), outcome("continue")], { stopReason: "toolUse" }),
		], undefined, plugin ? () => ({ instructions: [], tools: [], questionTypes: [{ pluginId: "fixture", definition, variant: "teach", signal: new AbortController().signal, requireActive() {} }] }) : undefined);
		await fixture.session().send({ type: "text", text: "Explain" });
		const record = chatStore.getChat(fixture.chat.id)!;
		const snapshot = pendingPluginQuestionOf(record.messages);
		const answers = plugin ? preparePluginQuestionAnswer({ id: fixture.chat.id, messages: record.messages }, { type: "plugin-question-answer", questionId: snapshot!.questionId, occurrence: snapshot!.occurrence, answer: "Mercury" }, () => ({ status: "available", definition, signal: new AbortController().signal, requireActive() {} })) : [newAnswerResult("question", "quiz", { kind: "quiz", questionText: quiz.question, dontKnow: false, answers: [], answeredAt: new Date().toISOString() })];
		chatStore.saveMessages(fixture.chat.id, [...record.messages, ...answers]);
		const session = fixture.session();
		await session.continueIfOwed(session.getState().nativeMessages);
		assert.equal(session.getState().error, null);
		assert.equal(fixture.requests(), 2);
		const rendered = await mount(fixture);
		try { assert.equal(!!continueButton(rendered.document), true, "mid-lesson rewrite can continue"); }
		finally { await rendered.close(); }
	});
}

for (const value of ["await-input", "complete"] as const) {
	test(`healed ${value} outcome remains stopped after persistence and reload`, async () => {
		const fixture = lesson([fauxAssistantMessage([fauxText("Wait here."), outcome(JSON.stringify(value))], { stopReason: "toolUse" })]);
		const session = fixture.session();
		await session.send({ type: "text", text: "Explain" });
		assert.equal(session.getState().error, null);
		const record = chatStore.getChat(fixture.chat.id)!;
		const response = record.messages.findLast(message => message.role === "assistant")!;
		assert.ok(response.role === "assistant");
		assert.ok(response.content.some(block => block.type === "toolCall" && block.name === "response_outcome" && block.arguments.outcome === JSON.stringify(value)), "the saved declaration retains raw provider arguments");
		assert.ok(record.messages.some(message => message.role === "toolResult" && message.toolName === "response_outcome" && !message.isError && (message.details as { outcome?: string })?.outcome === value), "execution healed and accepted the outcome");
		const rendered = await mount(fixture);
		try {
			assert.equal(!!continueButton(rendered.document), false, "healed waiting/completion must not become fallback permission");
			assert.equal(fixture.requests(), 1);
		} finally { await rendered.close(); }
		const bypass = await fixture.fetch("/api/chat", { method: "POST", body: JSON.stringify({ chatId: fixture.chat.id, input: { type: "learn-continue", responseId: response.id } }) });
		assert.equal(bypass.status, 400);
		assert.equal(fixture.requests(), 1);
	});
}

test("planning confirmation interrupted after answer write-ahead resumes exactly once on reload", async () => {
	const fixture = lesson([
		fauxAssistantMessage([fauxText("Here is the approach."), fauxToolCall("plan_init", { mermaid: "graph TD\nplanet-order[Planet order]" }), fauxToolCall("ask_user_question", { question: "Shall we use this plan?" }, { id: "plan-confirm" }), outcome("await-input")], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("The confirmed first teaching step."), outcome("continue")], { stopReason: "toolUse" }),
	]);
	const planning = fixture.session();
	await planning.send({ type: "text", text: "Plan the lesson" });
	assert.equal(planning.getState().error, null);
	assert.equal(fixture.requests(), 1);
	assert.equal(chatStore.getChat(fixture.chat.id)!.messages.at(-1)?.role, "custom", "plan presentation persists its UI snapshot after the tool results");
	const interrupted = await handleChatRequest(new Request("http://fixture/api/chat", {
		method: "POST", body: JSON.stringify({ chatId: fixture.chat.id, input: { type: "answer", toolCallId: "plan-confirm", answer: { kind: "ask", questionText: "Shall we use this plan?", dontKnow: false, answers: [], text: "Yes, use it.", answeredAt: new Date().toISOString() } } }),
	}), () => { throw new Error("Scripted interruption after confirmation write-ahead"); });
	assert.equal(interrupted.status, 500);
	const saved = chatStore.getChat(fixture.chat.id)!;
	assert.equal(saved.messages.at(-1)?.role, "toolResult", "the learner's confirmation survived before inference started");
	assert.ok(saved.messages.some(message => message.role === "custom" && message.customType === "plan-block"));
	assert.equal(saved.messages.filter(message => message.role === "toolResult" && message.toolName === "ask_user_question").length, 1);
	assert.equal(fixture.requests(), 1);
	assert.equal(SessionModel.needsContinuation(saved.messages), true, "the UI-only plan block cannot separate an answer from its owning response");
	let rendered = await mount(fixture);
	try {
		await until(() => rendered.document.body.textContent?.includes("The confirmed first teaching step.") === true && !!continueButton(rendered.document), "owed confirmation reaction after reload");
		assert.equal(fixture.requests(), 2);
	} finally { await rendered.close(); }
	rendered = await mount(fixture);
	try { assert.equal(fixture.requests(), 2, "settled recovery is not replayed on another reload"); assert.ok(continueButton(rendered.document)); }
	finally { await rendered.close(); }
});

test("a live invalid outcome stops without a repair call and reload offers manual fallback", async () => {
	const fixture = lesson([
		fauxAssistantMessage([fauxText("Feedback is ready to read."), outcome("not-an-outcome")], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("The deliberately requested next step."), outcome("await-input")], { stopReason: "toolUse" }),
	]);
	const session = fixture.session();
	await session.send({ type: "text", text: "Explain" });
	assert.equal(session.getState().error, null);
	assert.equal(fixture.requests(), 1, "schema rejection must not launch an outcome-repair request");
	const record = chatStore.getChat(fixture.chat.id)!;
	assert.ok(record.messages.some(message => message.role === "toolResult" && message.toolName === "response_outcome" && message.isError), "the actual validation failure is durable");
	const rendered = await mount(fixture);
	try {
		assert.match(rendered.document.body.textContent ?? "", /Continue when ready/);
		const button = continueButton(rendered.document);
		assert.ok(button);
		assert.equal(fixture.requests(), 1, "reload must not repair invalid metadata either");
		await rendered.click(button);
		await until(() => rendered.document.body.textContent?.includes("The deliberately requested next step.") === true && !continueButton(rendered.document), "explicit fallback continuation");
		assert.equal(fixture.requests(), 2);
	} finally { await rendered.close(); }
});
