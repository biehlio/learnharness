import React, { act } from "react";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createFauxCore, fauxAssistantMessage, fauxToolCall, fauxText, fauxThinking, type FauxResponseStep } from "@earendil-works/pi-ai";
import type { PiEngine } from "../src/agent/models.ts";
import type { AgentBuildOptions } from "../src/agent/teacher-agent.ts";

const scratch = mkdtempSync(path.join(tmpdir(), "lh-learn-outcome-"));
const savedEnv = process.env;
process.env = { NODE_ENV: "test", PATH: savedEnv.PATH, HOME: scratch, LH_DATA_DIR: path.join(scratch, "data"), LH_AUTH_FILE: path.join(scratch, "auth.json"), OPENROUTER_API_KEY: "scripted-only" };
writeFileSync(process.env.LH_AUTH_FILE!, "{}");
(globalThis as Record<string, unknown>).React = React;
const { Chat } = await import("../components/chat.tsx");
const { SessionModel } = await import("../components/session-core.ts");
const { ServerEventsProvider } = await import("../components/server-events.tsx");
const { mountPluginChrome } = await import("./helpers/plugin-chrome.tsx");
const { handleChatRequest } = await import("../src/server/chat-handler.ts");
const { createTeacherAgent, createPracticeAgent } = await import("../src/agent/teacher-agent.ts");
const { runningTurn, settledTurnResponse } = await import("../src/server/turn-runs.ts");
const { chatStore } = await import("../src/store/chats.ts");
const { jobStore } = await import("../src/store/jobs.ts");
const { buildAnswer, normalizeOptions, resolveCorrect } = await import("../src/core/question-core.ts");
const { learnResponseState } = await import("../src/core/learn-outcome.ts");
after(() => { process.env = savedEnv; rmSync(scratch, { recursive: true, force: true }); });

const quiz = { question: "Which planet is nearest the Sun?", options: [{ label: "Mercury" }, { label: "Venus" }], correctAnswer: "Mercury", explanation: "Mercury is innermost.", type: "check", nodeId: "planet-order" };
const outcome = (value: string) => fauxToolCall("response_outcome", { outcome: value });
const model = { provider: "openrouter", id: "z-ai/glm-5.3-flash" };
const syntheticPng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP8z8DwHwAFBQIAgJbjwgAAAABJRU5ErkJggg==";

function lesson(steps: FauxResponseStep[], kind?: "practice", pluginContributions?: AgentBuildOptions["pluginContributions"], engineModelId?: string) {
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
	const engine: PiEngine = { model: { ...faux.getModel(), ...(engineModelId ? { id: engineModelId } : {}) }, streamFn: faux.streamSimple };
	const factory: Parameters<typeof handleChatRequest>[1] = opts => kind === "practice"
		? createPracticeAgent({ chatId: chat.id, chatStore }, { ...opts, engine })
		: createTeacherAgent({ chatId: chat.id, chatStore, jobStore, spawn() {} }, { ...opts, engine, chatId: chat.id, pluginContributions });
	const submissions: import("../src/core/input-events.ts").ChatInput[] = [];
	const fetch: typeof globalThis.fetch = async (input, init) => {
		const url = String(input);
		if (url === "/api/models") return Response.json({ providers: [{ id: "openrouter", keyPresent: true }], models: [{ ...model, name: "Scripted", input: ["text"], supportedLevels: ["off"], cost: null, contextWindow: 8192, maxTokens: 1024 }], slots: { strong: { model }, cheap: { model }, vision: { model } }, defaults: { model }, rolePins: {} });
		if (url === "/api/settings") return Response.json({});
		if (url === `/api/chats/${chat.id}`) return Response.json({ ...chatStore.getChat(chat.id), turnInFlight: !!runningTurn(chat.id) });
		if (url === `/api/chats/${chat.id}/side-chats`) return Response.json({ threads: [] });
		if (url.startsWith(`/api/chats/${chat.id}/images/`)) return Response.json({ mimeType: "image/png", data: syntheticPng, width: 1, height: 1 });
		if (url === `/api/jobs?chatId=${chat.id}`) return Response.json({ jobs: [], turnInFlight: !!runningTurn(chat.id) });
		if (url === "/api/chat") {
			submissions.push(JSON.parse(String(init?.body)).input);
			return handleChatRequest(new Request("http://fixture/api/chat", init), factory);
		}
		if (url === `/api/chats/${chat.id}/stream`) return runningTurn(chat.id) ? new Response(runningTurn(chat.id)!.subscribe()) : settledTurnResponse();
		assert.fail(`Unexpected fixture request: ${url}`);
	};
	const session = () => new SessionModel({ chatId: chat.id, initialMessages: chatStore.getChat(chat.id)!.messages, fetch });
	return { chat, fetch, session, factory, submissions, requests: () => requests };
}

async function mount(fixture: ReturnType<typeof lesson>, props: { initialError?: string; initiallyCompacting?: boolean; initiallyInFlight?: boolean; initialMessages?: import("../src/core").LhMessage[] } = {}, frontend: import("../src/core").PluginFrontendModule = { activate() {} }) {
	const observers = ["ResizeObserver", "IntersectionObserver"] as const;
	const savedObservers = observers.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
	Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} }, IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} } });
	const notifications = new Map<string, (data: string) => void>();
	const connect = () => ({ close() {}, onOpen() {}, onEvent(name: string, callback: (data: string) => void) { notifications.set(name, callback); } });
	const mounted = await mountPluginChrome(frontend, <ServerEventsProvider connect={connect}><Chat chatId={fixture.chat.id} kind={fixture.chat.kind === "practice" ? "practice" : "teach"} title="Outcome fixture" initialMessages={chatStore.getChat(fixture.chat.id)!.messages} initialConfigured {...props} /></ServerEventsProvider>, {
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
	return { ...mounted, notify(name: string, payload: unknown) { notifications.get(name)?.(JSON.stringify(payload)); }, async close() { await mounted.close(); for (const [key, descriptor] of savedObservers) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); } } };
}

function continueButton(document: Document) { return [...document.querySelectorAll<HTMLButtonElement>("button")].find(button => /^Continue(?: now)?$/.test(button.textContent?.trim() ?? "")); }
function assertLearnInfoPanel(panel: Element) {
	assert.ok(panel.classList.contains("rounded-lg"));
	assert.ok(panel.classList.contains("border"));
	assert.ok(panel.classList.contains("bg-muted/50"), "theme-aware muted background");
	assert.ok(panel.querySelector('svg[aria-hidden="true"].lucide-info'), "decorative info icon beside text");
}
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
			const panel = button.closest('[aria-live="off"]')!;
			assertLearnInfoPanel(panel);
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

for (const value of ["continue", "await-input", "complete"] as const) {
	test(`plan approval recovers empty ${value} inside the admitted answer without another learner event`, async () => {
		const correction = Promise.withResolvers<ReturnType<typeof fauxAssistantMessage>>();
		let correctiveContext: import("@earendil-works/pi-ai").Context | undefined;
		const fixture = lesson([
			fauxAssistantMessage([fauxText("Here is the approach."), fauxToolCall("plan_init", { mermaid: "graph TD\nplanet-order[Planet order]" }), fauxToolCall("ask_user_question", { question: "Start this plan?", options: [{ label: "Yes" }, { label: "Revise" }] }, { id: "plan-confirm" }), outcome("await-input")], { stopReason: "toolUse" }),
			fauxAssistantMessage([outcome(value)], { stopReason: "toolUse" }),
			async context => { correctiveContext = context; return correction.promise; },
		]);
		const session = fixture.session();
		assert.equal(await session.send({ type: "text", text: "Plan the lesson" }), true);
		const options = normalizeOptions([{ label: "Yes" }, { label: "Revise" }]);
		const answer = buildAnswer({ id: "plan-confirm", kind: "ask", question: "Start this plan?", mode: "single-select", options, correctIndices: [], createdAt: new Date().toISOString() }, { values: [options[0]!.value] });
		const sent = session.send({ type: "answer", toolCallId: "plan-confirm", answer });
		await until(() => fixture.requests() === 3, "same answer starts corrective request");
		const rendered = await mount(fixture, { initiallyInFlight: true });
		try {
			assert.ok(rendered.document.querySelector('[role="status"][aria-label="Thinking"]'), "main working indicator throughout corrective request");
			assert.ok(runningTurn(fixture.chat.id), "main turn remains in flight");
			assert.equal(continueButton(rendered.document), undefined);
			const instruction = "Your last response contained no learner-facing material and left no question to answer. Respond to the learner’s latest input with visible teaching, a genuine question, or an explicit conclusion. Do not return outcome metadata alone.";
			assert.ok(correctiveContext!.messages.some(message => message.role === "system" && JSON.stringify(message.content).includes(instruction)), "correction is an internal instruction");
			assert.ok(!correctiveContext!.messages.some(message => message.role === "user" && JSON.stringify(message.content).includes(instruction)), "never fabricated learner speech");
			await act(async () => {
				correction.resolve(fauxAssistantMessage([fauxText("The first teaching step."), outcome("await-input")], { stopReason: "toolUse" }));
				assert.equal(await sent, true);
			});
			assert.equal(session.getState().error, null);
			assert.equal(session.getState().status, "ready");
			assert.equal(SessionModel.needsContinuation(session.getState().nativeMessages), false);
			const saved = chatStore.getChat(fixture.chat.id)!;
			assert.ok(saved.messages.some(message => message.role === "custom" && message.customType === "plan-block"));
			assert.equal(saved.messages.filter(message => message.role === "toolResult" && message.toolName === "ask_user_question").length, 1);
			assert.ok(saved.messages.some(message => message.role === "toolResult" && message.toolName === "response_outcome" && !message.isError && (message.details as { outcome?: string })?.outcome === value), "empty native declaration and successful acknowledgment remain durable");
			assert.match(JSON.stringify(session.getState().messages), /The first teaching step/);
			assert.equal(fixture.requests(), 3);
			assert.equal(fixture.submissions.length, 2, "one plan request and one approval, no recovery POST");
			assert.equal(chatStore.getChat(fixture.chat.id)!.messages.filter(message => message.role === "user").length, 1, "no second user event");
		} finally { correction.resolve(fauxAssistantMessage("Cleanup")); await rendered.close(); }
	});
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

for (const value of ["continue", "await-input", "complete"] as const) {
	for (const material of ["prose before read", "delivered output tool", "displayed plan", "shown image", "read trace only", "dispatch acknowledgment only"] as const) {
		test(`${value} validates the whole reply: ${material}`, async () => {
			const file = path.join(scratch, material === "shown image" ? "synthetic.png" : "synthetic.txt");
			writeFileSync(file, material === "shown image" ? Buffer.from(syntheticPng, "base64") : "Synthetic technical trace only.");
			const tool = material === "delivered output tool" ? fauxToolCall("send_to_user", { message: "Delivered explanation from an earlier model step." })
				: material === "displayed plan" ? fauxToolCall("plan_init", { mermaid: "graph TD\nplanet-order[Planet order]" })
				: material === "shown image" ? fauxToolCall("show_image", { path: file, caption: "Synthetic learner material" })
				: material === "dispatch acknowledgment only" ? fauxToolCall("research", { question: "Synthetic undispatched research" })
				: fauxToolCall("read", { path: file });
			const fixture = lesson([
				fauxAssistantMessage([fauxToolCall("quiz", quiz, { id: "question" })], { stopReason: "toolUse" }),
				fauxAssistantMessage([...(material === "prose before read" ? [fauxText("Please choose what to examine next.")] : []), tool], { stopReason: "toolUse" }),
				fauxAssistantMessage([outcome(value)], { stopReason: "toolUse" }),
				...(["read trace only", "dispatch acknowledgment only"].includes(material) ? [fauxAssistantMessage([outcome(value)], { stopReason: "toolUse" })] : []),
			], undefined, undefined, material === "delivered output tool" ? "claude-scripted" : undefined);
			await answerQuestion(fixture);
			const expectedRequests = ["read trace only", "dispatch acknowledgment only"].includes(material) ? 4 : 3;
			assert.equal(fixture.requests(), expectedRequests, "whole-reply material avoids recovery; technical traces allow just one");
			const record = chatStore.getChat(fixture.chat.id)!;
			assert.ok(record.messages.some(message => message.role === "toolResult" && message.toolCallId === tool.id && !message.isError), "the actual intermediate tool succeeded");
			const responseId = record.messages.findLast(message => message.role === "assistant")!.id;
			const meaningful = !["read trace only", "dispatch acknowledgment only"].includes(material);
			const rendered = await mount(fixture);
			try {
				if (material === "prose before read") assert.match(rendered.document.body.textContent!, /Please choose what to examine next/);
				if (material === "delivered output tool") assert.match(rendered.document.body.textContent!, /Delivered explanation from an earlier model step/);
				if (material === "displayed plan") assert.ok(rendered.document.querySelector('[data-testid="plan-block-full"]'));
				if (material === "shown image") await until(() => !!rendered.document.querySelector('[data-testid="image-card"]'), "shown image renders");
				assert.equal(!!continueButton(rendered.document), value === "continue" || !meaningful, "only learner material, not technical traces or start ACKs, can justify an outcome");
				assert.deepEqual(learnResponseState(record.messages), { responseId, ...(meaningful ? { outcome: value } : {}) });
				if (meaningful && value !== "continue") {
					const bypass = await fixture.fetch("/api/chat", { method: "POST", body: JSON.stringify({ chatId: fixture.chat.id, input: { type: "learn-continue", responseId } }) });
					assert.equal(bypass.status, 400, "the server preserves the same visible terminal stop");
				}
				assert.equal(fixture.requests(), expectedRequests);
			} finally { await rendered.close(); }
		});
	}

	test(`a new learner input cannot borrow an earlier reply's prose for ${value}`, async t => {
		const fixture = lesson([
			fauxAssistantMessage([fauxText("Earlier learner-visible reply."), outcome("await-input")], { stopReason: "toolUse" }),
			fauxAssistantMessage([outcome(value)], { stopReason: "toolUse" }),
			fauxAssistantMessage([outcome(value)], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("Deliberate continuation."), outcome("complete")], { stopReason: "toolUse" }),
		]);
		await fixture.session().send({ type: "text", text: "First input" });
		const rendered = await mount(fixture);
		t.mock.timers.enable({ apis: ["Date", "setInterval"] });
		try {
			await sendEditor(rendered, "A new input starts a new reply");
			await until(() => !!continueButton(rendered.document), "new invisible terminal reply falls back manually");
			assert.match(rendered.document.body.textContent!, /Continue when ready/);
			assert.doesNotMatch(rendered.document.body.textContent!, /Continuing in/);
			await act(async () => { t.mock.timers.tick(60_000); });
			assert.equal(fixture.requests(), 3, "double-empty stops after one recovery without a timer");
			await rendered.click(continueButton(rendered.document)!);
			await until(() => rendered.document.body.textContent?.includes("Deliberate continuation.") === true && !continueButton(rendered.document), "fresh manual fallback admitted");
			assert.equal(fixture.requests(), 4);
		} finally { t.mock.timers.reset(); await rendered.close(); }
	});

	for (const delivery of ["material", "abort status", "failed artifact"] as const) test(`${value} counts only a newly delivered artifact at the automatic input boundary (${delivery})`, async () => {
		const { buildSubagentSteer, buildAbortSteer } = await import("../src/core/contracts/jobs.ts");
		const job = { id: "synthetic-visual", kind: "visual" as const, toolCallId: "synthetic-visual-call" };
		const fixture = lesson([
			fauxAssistantMessage([fauxText("An older reply cannot authorize a new stop."), outcome("await-input")], { stopReason: "toolUse" }),
			fauxAssistantMessage([outcome(value)], { stopReason: "toolUse" }),
			fauxAssistantMessage([outcome(value)], { stopReason: "toolUse" }),
			fauxAssistantMessage([outcome(value)], { stopReason: "toolUse" }),
		]);
		const session = fixture.session();
		await session.send({ type: "text", text: "First input" });
		const record = chatStore.getChat(fixture.chat.id)!;
		const marker = delivery === "abort status" ? buildAbortSteer(job) : buildSubagentSteer(job, { svg: delivery === "material" ? '<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30"><circle cx="15" cy="15" r="10"/></svg>' : "", notes: "Synthetic job result" });
		chatStore.saveMessages(fixture.chat.id, [...record.messages, marker]);
		assert.equal(await fixture.session().send({ type: "continue" }), true);
		assert.equal(fixture.requests(), 2);
		const responseId = chatStore.getChat(fixture.chat.id)!.messages.findLast(message => message.role === "assistant")!.id;
		const rendered = await mount(fixture);
		try {
			assert.equal(!!continueButton(rendered.document), value === "continue" || delivery !== "material", "actual delivered artifact counts, never arbitrary marker text or older prose");
			assert.deepEqual(learnResponseState(chatStore.getChat(fixture.chat.id)!.messages), { responseId, ...(delivery === "material" ? { outcome: value } : {}) });
			if (delivery === "material") {
				assert.ok(rendered.document.querySelector('[data-testid="visual-card"]'));
				if (value !== "continue") {
					const bypass = await fixture.fetch("/api/chat", { method: "POST", body: JSON.stringify({ chatId: fixture.chat.id, input: { type: "learn-continue", responseId } }) });
					assert.equal(bypass.status, 400);
				}
				await sendEditor(rendered, "A new input cannot borrow the earlier artifact");
				await until(() => !!continueButton(rendered.document), "older delivered artifact is outside the new reply");
				assert.match(rendered.document.body.textContent!, /Continue when ready/);
			}
			assert.equal(fixture.requests(), delivery === "material" ? 4 : 2);
		} finally { await rendered.close(); }
	});
}

for (const value of ["continue", "await-input", "complete"] as const) for (const tool of ["quiz", "ask_user_question"] as const) {
	test(`${value} with only a pending ${tool} cannot expose the empty-reply fallback`, async () => {
		const fixture = lesson([fauxAssistantMessage([fauxToolCall(tool, tool === "quiz" ? quiz : { question: "Accept this direction?" }, { id: "question" }), outcome(value)], { stopReason: "toolUse" })]);
		await fixture.session().send({ type: "text", text: "Explain" });
		const responseId = chatStore.getChat(fixture.chat.id)!.messages.findLast(message => message.role === "assistant")!.id;
		const rendered = await mount(fixture);
		try {
			assert.equal(continueButton(rendered.document), undefined);
			assert.match(rendered.document.body.textContent!, tool === "quiz" ? /Check your understanding/ : /Accept this direction/);
			const bypass = await fixture.fetch("/api/chat", { method: "POST", body: JSON.stringify({ chatId: fixture.chat.id, input: { type: "learn-continue", responseId } }) });
			assert.equal(bypass.status, 400);
			assert.equal(fixture.requests(), 1);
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

for (const value of ["continue", "await-input", "complete"] as const) test(`unresolved plugin questions, including unreadable saved occurrences, override ${value} permission`, async () => {
	const { Type } = await import("typebox");
	const { preparePluginQuestionType } = await import("../src/core/plugin-questions.ts");
	const { pendingPluginQuestionOf } = await import("../src/core/native-messages.ts");
	const definition = preparePluginQuestionType({ id: "code", label: "Code answer", contractVersion: 1, showThinking: false, questionSchema: Type.Object({}), answerSchema: Type.String(), probe: { toolName: "plugin_code", description: "Pose a code question." } });
	const fixture = lesson([fauxAssistantMessage([fauxToolCall("plugin_code", { question: "Write a value.", payload: {} }), outcome(value)], { stopReason: "toolUse" })], undefined,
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

test("plugin Practice action views detach observable submission drafts without saving or submitting", async () => {
	const fixture = lesson([], "practice");
	const snapshot: import("../src/core").PluginProblemSnapshot = {
		protocolVersion: 1, problemId: "view-problem", pluginId: "fixture", typeId: "code", label: "Code problem", contractVersion: 1,
		input: { statement: "Implement a value.", mode: "composition", modelSolution: "Private solution", payload: {} },
		problemSchema: { type: "object" }, submissionSchema: { type: "object" }, requiresSubmissionRefinement: false, requiresProcessing: false,
	};
	chatStore.saveMessages(fixture.chat.id, [
		{ ...fauxAssistantMessage([fauxToolCall("code_problem", { ...snapshot.input }, { id: "view-call" })], { stopReason: "toolUse" }), id: "view-pose" },
		{ id: "view-result", role: "toolResult", toolCallId: "view-call", toolName: "code_problem", content: [], details: JSON.parse(JSON.stringify({ pluginProblem: snapshot })), isError: false, timestamp: 1 },
	]);
	const before = structuredClone(chatStore.getChat(fixture.chat.id)!.messages);
	let captured: import("../src/core").PluginSessionViewContext | undefined;
	const rendered = await mount(fixture, {}, { activate(context) {
		context.registerAction({ id: "read", name: "Read problem draft", run(action) { if (action.surface === "session") captured = action.view; } });
		context.placeAction({ id: "read", actionId: "read", location: "top-bar", sessions: ["practice"] });
	} });
	try {
		await act(async () => { rendered.document.querySelector<HTMLButtonElement>('[data-plugin-action="fixture/read"]')!.click(); });
		assert.equal(captured?.input.type, "plugin-problem-submission");
		if (captured?.input.type !== "plugin-problem-submission") assert.fail("Expected the actual problem view");
		assert.deepEqual(captured.input.draft, { submission: { status: "empty" }, thinking: "" });
		assert.ok(Object.isFrozen(captured.input.draft));
		assert.deepEqual(chatStore.getChat(fixture.chat.id)!.messages, before, "view capture never saves or submits");
		assert.equal(fixture.requests(), 0);
	} finally { await rendered.close(); }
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

test("new Learn feedback counts down a full 15 seconds, repeats for new prose, and immediate controls spend each response once", async t => {
	const fixture = lesson([
		fauxAssistantMessage([fauxText("First reading interval."), outcome("continue")], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Second reading interval."), outcome("continue")], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Third reading interval."), outcome("continue")], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Finished."), outcome("complete")], { stopReason: "toolUse" }),
	]);
	const rendered = await mount(fixture);
	t.mock.timers.enable({ apis: ["Date", "setInterval"] });
	try {
		await sendEditor(rendered, "Explain");
		await until(() => rendered.document.body.textContent?.includes("Continuing in 15s") === true, "fresh response countdown");
		assert.match(rendered.document.querySelector("[data-attachment-composer]")!.previousElementSibling!.textContent!, /Continuing in 15s.*Pause.*Continue now/);
		await act(async () => { t.mock.timers.tick(14_000); });
		assert.match(rendered.document.body.textContent!, /Continuing in 1s/);
		assert.equal(fixture.requests(), 1);
		await act(async () => { t.mock.timers.tick(1000); });
		await until(() => rendered.document.body.textContent?.includes("Second reading interval.") === true && rendered.document.body.textContent.includes("Continuing in 15s"), "second interval");
		assert.equal(fixture.requests(), 2);
		const pause = [...rendered.document.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === "Pause")!;
		await rendered.click(pause);
		assert.match(rendered.document.body.textContent!, /Paused/);
		await act(async () => { t.mock.timers.tick(60_000); });
		assert.equal(fixture.requests(), 2);
		await act(async () => { continueButton(rendered.document)!.click(); continueButton(rendered.document)?.click(); });
		await until(() => rendered.document.body.textContent?.includes("Third reading interval.") === true && rendered.document.body.textContent.includes("Continuing in 15s"), "Continue advances immediately");
		assert.equal(fixture.requests(), 3);
		await act(async () => { continueButton(rendered.document)!.click(); continueButton(rendered.document)?.click(); t.mock.timers.tick(15_000); });
		await until(() => rendered.document.body.textContent?.includes("Finished.") === true && !continueButton(rendered.document), "Continue now and expiry cannot duplicate");
		await act(async () => { t.mock.timers.tick(60_000); });
		assert.equal(fixture.requests(), 4);
	} finally { t.mock.timers.reset(); await rendered.close(); }
});

test("Learn notices hide visual ticks while Pause and Continue now have focus and keep stable state announcements", async t => {
	const fixture = lesson([
		fauxAssistantMessage([fauxText("Read this teaching step."), outcome("continue")], { stopReason: "toolUse" }),
		fauxAssistantMessage("A manual next step."),
		fauxAssistantMessage([fauxText("Read another teaching step."), outcome("continue")], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Finished."), outcome("complete")], { stopReason: "toolUse" }),
	]);
	const rendered = await mount(fixture);
	t.mock.timers.enable({ apis: ["Date", "setInterval"] });
	try {
		const announcement = rendered.document.querySelector('[role="status"][aria-live="polite"][aria-atomic="true"]');
		assert.ok(announcement, "the polite announcer is mounted before a countdown starts");
		assert.equal(announcement.textContent, "Continue when ready");
		await sendEditor(rendered, "Explain");
		await until(() => !!continueButton(rendered.document), "countdown starts");
		assert.equal(announcement.textContent, "Continuing in 15s");
		const button = continueButton(rendered.document)!;
		const panel = button.closest('[aria-live="off"]');
		assert.ok(panel, "the visual notice opts out of ancestor transcript announcements");
		assert.ok(panel.closest('[role="log"]'), "exercise the real live transcript ancestor");
		assert.ok(!panel.contains(announcement), "stable announcements are separate from visual ticks and controls");
		assert.equal(panel.querySelector('[role="status"], [aria-live="polite"], [aria-live="assertive"]'), null);
		assert.equal(button.textContent, "Continue now");
		const controls = [...panel.querySelectorAll<HTMLButtonElement>("button")];
		assert.deepEqual(controls.map(control => control.textContent), ["Pause", "Continue now"]);
		for (const control of controls) {
			assert.equal(control.tagName, "BUTTON", "native keyboard-operable controls remain buttons");
			assert.equal(control.getAttribute("type"), "button");
			assert.equal(control.hasAttribute("disabled"), false);
			assert.notEqual(control.getAttribute("tabindex"), "-1");
			for (let element: Element | null = control; element; element = element.parentElement) {
				assert.notEqual(element.getAttribute("aria-hidden"), "true");
				assert.equal(element.hasAttribute("hidden"), false);
				assert.equal(element.hasAttribute("inert"), false);
			}
		}
		assert.equal(announcement.closest('[aria-hidden="true"], [hidden], [inert]'), null);
		const visualText = panel.firstElementChild!;
		assert.ok(visualText.querySelector("svg"), "decorative info icon belongs to the visual text subtree");
		// Fixture focus is shimmed; these DOM checks do not establish actual speech or browser keyboard navigation.
		for (let seconds = 14; seconds > 0; seconds--) {
			const focusedControl = controls[seconds % controls.length]!;
			await act(async () => { focusedControl.focus(); });
			assert.equal(rendered.document.activeElement, focusedControl);
			await act(async () => { t.mock.timers.tick(1000); });
			assert.equal(rendered.document.activeElement, focusedControl, "ticking preserves control focus");
			assert.equal(visualText.textContent, `Continuing in ${seconds}s`);
			assert.equal(visualText.getAttribute("aria-hidden"), "true", "visual ticks stay excluded even with focus inside the aria-live off region");
			assert.equal(visualText.querySelector("button"), null, "controls remain outside the hidden text subtree");
			assert.equal(announcement.textContent, "Continuing in 15s", "live text stays unchanged on every visual tick");
		}
		assert.equal(fixture.requests(), 1, "the 15-second interval has not expired early");
		await rendered.click([...panel.querySelectorAll<HTMLButtonElement>("button")].find(control => control.textContent === "Pause")!);
		assert.equal(announcement.textContent, "Paused");
		assert.match(panel.textContent!, /^PausedContinue$/);
		await act(async () => { t.mock.timers.tick(60_000); });
		assert.equal(fixture.requests(), 1);
		await rendered.click(continueButton(rendered.document)!);
		await until(() => announcement.textContent === "Continue when ready", "manual fallback transition announced");
		assert.equal(continueButton(rendered.document)!.textContent, "Continue");
		await rendered.click(continueButton(rendered.document)!);
		await until(() => announcement.textContent === "Continuing in 15s", "new countdown start announced");
		assert.equal(rendered.document.querySelector('[role="status"][aria-live="polite"][aria-atomic="true"]'), announcement, "announcer persists across states and working intervals");
		await rendered.click(continueButton(rendered.document)!);
		await until(() => rendered.document.body.textContent!.includes("Finished.") && !continueButton(rendered.document), "Continue now advances immediately");
		assert.equal(announcement.textContent, "", "no stale announcement after continuation ends");
		assert.equal(fixture.requests(), 4);
	} finally { t.mock.timers.reset(); await rendered.close(); }
});

test("typing pauses persistently through clearing and deliberate messages still process normally", async t => {
	const fixture = lesson([
		fauxAssistantMessage([fauxText("Read first."), outcome("continue")], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Reply processed."), outcome("continue")], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Next after explicit Continue."), outcome("await-input")], { stopReason: "toolUse" }),
	]);
	const rendered = await mount(fixture);
	t.mock.timers.enable({ apis: ["Date", "setInterval"] });
	try {
		await sendEditor(rendered, "Explain");
		await until(() => rendered.document.body.textContent?.includes("Continuing in 15s") === true, "first countdown");
		const editor = rendered.document.querySelector<HTMLElement>("[data-file-path-input]")!;
		await act(async () => { editor.replaceChildren(rendered.document.createTextNode("A reply")); editor.dispatchEvent(new window.Event("input", { bubbles: true })); });
		assert.match(rendered.document.body.textContent!, /Paused/);
		await act(async () => { t.mock.timers.tick(60_000); });
		assert.equal(fixture.requests(), 1);
		await act(async () => { editor.replaceChildren(); editor.dispatchEvent(new window.Event("input", { bubbles: true })); t.mock.timers.tick(60_000); });
		assert.match(rendered.document.body.textContent!, /Paused/);
		assert.equal(fixture.requests(), 1);
		await sendEditor(rendered, "Please explain my reply");
		await until(() => rendered.document.body.textContent?.includes("Reply processed.") === true && rendered.document.body.textContent.includes("Continuing in 15s"), "deliberate send reopens pacing");
		await act(async () => { editor.replaceChildren(rendered.document.createTextNode("More thinking")); editor.dispatchEvent(new window.Event("input", { bubbles: true })); });
		assert.match(rendered.document.body.textContent!, /Paused/);
		await rendered.click(continueButton(rendered.document)!);
		await until(() => rendered.document.body.textContent?.includes("Next after explicit Continue.") === true, "Continue is immediate after typing pause");
		assert.equal(fixture.requests(), 3);
	} finally { t.mock.timers.reset(); await rendered.close(); }
});

test("canonical history refreshed after a stale page seed cannot authorize a new countdown", async t => {
	const fixture = lesson([fauxAssistantMessage([fauxText("Historical feedback."), outcome("continue")], { stopReason: "toolUse" })]);
	await fixture.session().send({ type: "text", text: "Explain" });
	const rendered = await mount(fixture, { initialMessages: [] });
	t.mock.timers.enable({ apis: ["Date", "setInterval"] });
	try {
		await act(async () => { rendered.notify("record-changed", { chatId: fixture.chat.id }); });
		await until(() => !!continueButton(rendered.document), "fresh canonical history adopted");
		assert.doesNotMatch(rendered.document.body.textContent!, /Continuing in/);
		await act(async () => { t.mock.timers.tick(60_000); });
		assert.equal(fixture.requests(), 1);
	} finally { t.mock.timers.reset(); await rendered.close(); }
});

for (const result of ["missing", "invalid", "await-input", "complete", "error", "collapsed question", "decision"] as const) {
	test(`new ${result} response cannot start timed teaching`, async t => {
		const content = [fauxText("Read this response.")];
		const calls = result === "missing" || result === "error" ? [] : [outcome(result === "invalid" ? "invalid" : ["collapsed question", "decision"].includes(result) ? "continue" : result)];
		if (result === "collapsed question") calls.push(fauxToolCall("quiz", quiz, { id: "question" }));
		if (result === "decision") calls.push(fauxToolCall("ask_user_question", { question: "Accept this direction?" }, { id: "question" }));
		const fixture = lesson([fauxAssistantMessage([...content, ...calls], { stopReason: result === "error" ? "error" : calls.length ? "toolUse" : "stop", ...(result === "error" ? { errorMessage: "Scripted failure" } : {}) })]);
		const rendered = await mount(fixture);
		t.mock.timers.enable({ apis: ["Date", "setInterval"] });
		try {
			await sendEditor(rendered, "Explain");
			await until(() => rendered.document.body.textContent?.includes("Read this response.") === true && !rendered.document.querySelector('[role="status"][aria-label="Thinking"]'), "stopped response");
			assert.doesNotMatch(rendered.document.body.textContent!, /Continuing in/);
			assert.equal(!!continueButton(rendered.document), result === "missing" || result === "invalid");
			if (result === "collapsed question") assert.match(rendered.document.body.textContent!, /Check your understanding/);
			await act(async () => { t.mock.timers.tick(60_000); });
			assert.equal(fixture.requests(), 1);
		} finally { t.mock.timers.reset(); await rendered.close(); }
	});
}

test("main work and reconciliation finish before reading time begins; leaving during work pauses without cancelling it", async t => {
	const next = Promise.withResolvers<ReturnType<typeof fauxAssistantMessage>>();
	const fixture = lesson([async () => next.promise, fauxAssistantMessage([fauxText("Explicit next step."), outcome("await-input")], { stopReason: "toolUse" })]);
	const canonical = Promise.withResolvers<Response>();
	const fetchFixtureRequest = fixture.fetch;
	let holdCanonical = false, syncing = false;
	fixture.fetch = async (input, init) => {
		if (holdCanonical && String(input) === `/api/chats/${fixture.chat.id}`) { syncing = true; return canonical.promise; }
		return fetchFixtureRequest(input, init);
	};
	const rendered = await mount(fixture);
	t.mock.timers.enable({ apis: ["Date", "setInterval"] });
	try {
		await sendEditor(rendered, "Explain");
		await until(() => fixture.requests() === 1, "work started");
		await act(async () => { t.mock.timers.tick(30_000); });
		assert.ok(rendered.document.querySelector('[role="status"][aria-label="Thinking"]'));
		await act(async () => { Object.defineProperty(rendered.document, "visibilityState", { configurable: true, value: "hidden" }); rendered.document.dispatchEvent(new window.Event("visibilitychange")); });
		holdCanonical = true;
		await act(async () => { next.resolve(fauxAssistantMessage([fauxText("Work finished while away."), outcome("continue")], { stopReason: "toolUse" })); });
		await until(() => syncing, "reconciliation starts");
		await act(async () => { t.mock.timers.tick(30_000); });
		assert.ok(rendered.document.querySelector('[role="status"][aria-label="Thinking"]'));
		await act(async () => { holdCanonical = false; canonical.resolve(Response.json(chatStore.getChat(fixture.chat.id))); });
		await until(() => rendered.document.body.textContent?.includes("Paused") === true, "hidden work settles without cancellation");
		await act(async () => { Object.defineProperty(rendered.document, "visibilityState", { configurable: true, value: "visible" }); rendered.document.dispatchEvent(new window.Event("visibilitychange")); t.mock.timers.tick(60_000); });
		assert.equal(fixture.requests(), 1);
		await rendered.click(continueButton(rendered.document)!);
		await until(() => rendered.document.body.textContent?.includes("Explicit next step.") === true, "return requires explicit Continue");
		assert.equal(fixture.requests(), 2);
	} finally { next.resolve(fauxAssistantMessage("Stopped")); canonical.resolve(Response.json(chatStore.getChat(fixture.chat.id))); t.mock.timers.reset(); await rendered.close(); }
});

test("compaction and newer canonical decisions invalidate an already eligible interval", async t => {
	const fixture = lesson([fauxAssistantMessage([fauxText("Read first."), outcome("continue")], { stopReason: "toolUse" }), fauxAssistantMessage([fauxText("Manual next."), outcome("continue")], { stopReason: "toolUse" })]);
	const rendered = await mount(fixture);
	t.mock.timers.enable({ apis: ["Date", "setInterval"] });
	try {
		await sendEditor(rendered, "Explain");
		await until(() => rendered.document.body.textContent?.includes("Continuing in 15s") === true, "countdown");
		await act(async () => { t.mock.timers.tick(14_000); rendered.notify("compaction-changed", { chatId: fixture.chat.id, running: true }); t.mock.timers.tick(1000); });
		assert.equal(continueButton(rendered.document), undefined);
		await act(async () => { t.mock.timers.tick(60_000); rendered.notify("compaction-changed", { chatId: fixture.chat.id, running: false }); });
		assert.match(rendered.document.body.textContent!, /Paused/);
		await act(async () => { t.mock.timers.tick(60_000); });
		assert.equal(fixture.requests(), 1);
		await rendered.click(continueButton(rendered.document)!);
		await until(() => rendered.document.body.textContent?.includes("Manual next.") === true && rendered.document.body.textContent.includes("Continuing in 15s"), "new interval");
		// Another window resolves the session to a waiting decision. The old
		// interval must not spend its earlier response's permission.
		const record = chatStore.getChat(fixture.chat.id)!;
		const decision = fauxAssistantMessage([fauxText("Choose before continuing."), outcome("await-input")], { stopReason: "toolUse" });
		const call = decision.content.find(block => block.type === "toolCall")!;
		chatStore.saveMessages(fixture.chat.id, [...record.messages, { ...decision, id: "new-decision" }, { id: "decision-outcome", role: "toolResult", toolCallId: call.id, toolName: "response_outcome", content: [], details: { outcome: "await-input" }, isError: false, timestamp: Date.now() }]);
		await act(async () => { rendered.notify("record-changed", { chatId: fixture.chat.id }); });
		await until(() => rendered.document.body.textContent?.includes("Choose before continuing.") === true && !continueButton(rendered.document), "new canonical decision");
		await act(async () => { t.mock.timers.tick(60_000); });
		assert.equal(fixture.requests(), 2);
	} finally { t.mock.timers.reset(); await rendered.close(); }
});

test("returning Learn view refreshes a cached idle page seed into paused Continue without notifications", async t => {
	const fixture = lesson([fauxAssistantMessage([fauxText("Saved while the cached page was away."), outcome("continue")], { stopReason: "toolUse" })]);
	await fixture.session().send({ type: "text", text: "Explain" });
	const rendered = await mount(fixture, { initialMessages: [] });
	t.mock.timers.enable({ apis: ["Date", "setInterval"] });
	try {
		await until(() => rendered.document.body.textContent?.includes("Paused") === true && !!continueButton(rendered.document), "return refreshed from durable truth");
		assert.match(rendered.document.body.textContent!, /Saved while the cached page was away/);
		await act(async () => { t.mock.timers.tick(60_000); });
		assert.equal(fixture.requests(), 1);
	} finally { t.mock.timers.reset(); await rendered.close(); }
});

for (const initiallyInFlight of [true, false]) {
	test(`return ${initiallyInFlight ? "reattaches known" : "discovers missed"} running work without resurrecting timed advancement`, async t => {
		const response = Promise.withResolvers<ReturnType<typeof fauxAssistantMessage>>();
		const fixture = lesson([async () => response.promise, fauxAssistantMessage([fauxText("Explicitly continued after return."), outcome("await-input")], { stopReason: "toolUse" })]);
		const sending = fixture.session().send({ type: "text", text: "Explain" });
		await until(() => fixture.requests() === 1, "existing server work");
		const rendered = await mount(fixture, { initiallyInFlight, ...(initiallyInFlight ? {} : { initialMessages: [] }) });
		t.mock.timers.enable({ apis: ["Date", "setInterval"] });
		try {
			await until(() => !!rendered.document.querySelector('[role="status"][aria-label="Thinking"]'), "reattached work remains visible");
			await act(async () => { response.resolve(fauxAssistantMessage([fauxText("Existing work completed."), outcome("continue")], { stopReason: "toolUse" })); });
			await until(() => rendered.document.body.textContent?.includes("Existing work completed.") === true && rendered.document.body.textContent.includes("Paused"), "reattached response stays paused");
			await act(async () => { t.mock.timers.tick(60_000); });
			assert.equal(fixture.requests(), 1);
			await rendered.click(continueButton(rendered.document)!);
			await until(() => rendered.document.body.textContent?.includes("Explicitly continued after return.") === true, "Continue after reattachment");
			assert.equal(fixture.requests(), 2);
		} finally { response.resolve(fauxAssistantMessage("Stopped")); await sending; t.mock.timers.reset(); await rendered.close(); }
	});
}

for (const interruption of ["typing", "typing then clearing", "hide then return"] as const) {
	test(`delayed submission delivery preserves newer ${interruption} pause`, async t => {
		const fixture = lesson([
			fauxAssistantMessage([fauxText("First reading interval."), outcome("continue")], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("Prepared reply processed."), outcome("continue")], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("Explicit continuation processed."), outcome("continue")], { stopReason: "toolUse" }),
			fauxAssistantMessage([fauxText("Finished."), outcome("complete")], { stopReason: "toolUse" }),
		]);
		const release = Promise.withResolvers<void>();
		let hold = false, captured = "";
		const rendered = await mount(fixture, {}, { activate(context) {
			context.registerSubmissionInterceptor({ id: "deferred-reply", async intercept(input) {
				if (!hold || input.type !== "text") return;
				captured = input.content.text;
				await release.promise;
			} });
		} });
		t.mock.timers.enable({ apis: ["Date", "setInterval"] });
		try {
			await sendEditor(rendered, "Explain");
			await until(() => rendered.document.body.textContent?.includes("Continuing in 15s") === true, "normal initial send starts pacing");
			hold = true;
			await sendEditor(rendered, "Already submitted reply");
			await until(() => captured === "Already submitted reply", "interceptor holds the captured submission");
			assert.equal(fixture.requests(), 1, "preparation has not delivered the captured reply");
			const editor = rendered.document.querySelector<HTMLElement>("[data-file-path-input]")!;
			await act(async () => {
				if (interruption === "hide then return") {
					Object.defineProperty(rendered.document, "visibilityState", { configurable: true, value: "hidden" });
					rendered.document.dispatchEvent(new window.Event("visibilitychange"));
					Object.defineProperty(rendered.document, "visibilityState", { configurable: true, value: "visible" });
					rendered.document.dispatchEvent(new window.Event("visibilitychange"));
				} else {
					editor.replaceChildren(rendered.document.createTextNode("New unsent draft"));
					editor.dispatchEvent(new window.Event("input", { bubbles: true }));
					if (interruption === "typing then clearing") {
						editor.replaceChildren(); editor.dispatchEvent(new window.Event("input", { bubbles: true }));
					}
				}
				t.mock.timers.tick(30_000);
			});
			assert.equal(fixture.requests(), 1, "an interrupted preparation cannot expire the preceding countdown");
			await act(async () => { hold = false; release.resolve(); });
			await until(() => rendered.document.body.textContent?.includes("Prepared reply processed.") === true && !rendered.document.querySelector('[role="status"][aria-label="Thinking"]'), "captured reply processes despite the newer pause");
			assert.match(rendered.document.body.textContent!, /Paused/);
			assert.doesNotMatch(rendered.document.body.textContent!, /Continuing in/);
			if (interruption === "typing") assert.equal(editor.textContent, "New unsent draft", "accepted delivery preserves newer unsent input");
			await act(async () => { t.mock.timers.tick(60_000); });
			assert.equal(fixture.requests(), 2);
			await rendered.click(continueButton(rendered.document)!);
			await until(() => rendered.document.body.textContent?.includes("Explicit continuation processed.") === true && rendered.document.body.textContent.includes("Continuing in 15s"), "a later explicit Continue reopens pacing immediately");
			assert.equal(fixture.requests(), 3);
			await act(async () => { t.mock.timers.tick(15_000); });
			await until(() => rendered.document.body.textContent?.includes("Finished.") === true && !continueButton(rendered.document), "normal next interval expires exactly once");
			assert.equal(fixture.requests(), 4);
		} finally { release.resolve(); t.mock.timers.reset(); await rendered.close(); }
	});
}

for (const value of ["continue", "await-input", "complete"] as const) test(`double-empty ${value} recovery is bounded across tool loops and reload remains manual`, async () => {
	const file = path.join(scratch, "recovery-trace.txt");
	writeFileSync(file, "Technical trace, not teaching.");
	const fixture = lesson([
		fauxAssistantMessage([fauxToolCall("read", { path: file })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxThinking("Internal reasoning is not learner material."), outcome(value)], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxToolCall("read", { path: file })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxThinking("Still only internal reasoning."), outcome(value)], { stopReason: "toolUse" }),
	]);
	await fixture.session().send({ type: "text", text: "Explain" });
	assert.equal(fixture.requests(), 4, "one recovery budget for the application request, not each model step");
	assert.equal(fixture.submissions.length, 1);
	for (let reload = 0; reload < 2; reload++) {
		const rendered = await mount(fixture);
		try {
			assert.match(rendered.document.body.textContent!, /Continue when ready/);
			assert.ok(continueButton(rendered.document));
			assert.equal(fixture.requests(), 4, "saved empty terminal never repairs on reload");
		} finally { await rendered.close(); }
	}
});

for (const value of ["continue", "await-input"] as const) test(`automatic countdown with empty ${value} is not recovery authority, explicit fallback Continue is`, async t => {
	const fixture = lesson([
		fauxAssistantMessage([fauxText("Read the teaching."), outcome("continue")], { stopReason: "toolUse" }),
		fauxAssistantMessage([outcome(value)], { stopReason: "toolUse" }),
		fauxAssistantMessage([outcome(value)], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxText("Teaching after deliberate Continue."), outcome("complete")], { stopReason: "toolUse" }),
	]);
	const rendered = await mount(fixture);
	t.mock.timers.enable({ apis: ["Date", "setInterval"] });
	try {
		await sendEditor(rendered, "Explain");
		await until(() => rendered.document.body.textContent!.includes("Continuing in 15s"), "countdown");
		const countdown = continueButton(rendered.document)!.closest('[aria-live="off"]')!;
		assertLearnInfoPanel(countdown);
		await act(async () => { t.mock.timers.tick(15_000); });
		await until(() => rendered.document.body.textContent!.includes("Continue when ready"), "automatic empty response falls back");
		assert.doesNotMatch(rendered.document.body.textContent!, /Continuing in/);
		await act(async () => { t.mock.timers.tick(60_000); });
		assert.equal(fixture.requests(), 2, "no correction or further countdown after automatic continuation");
		assert.deepEqual(fixture.submissions[1], { type: "learn-continue", responseId: (fixture.submissions[1] as { responseId: string }).responseId, automatic: true });
		const automaticMarker = chatStore.getChat(fixture.chat.id)!.messages.find(message => message.role === "custom" && message.customType === "learn-continue");
		assert.equal((automaticMarker as { details: { automatic?: true } }).details.automatic, true, "saved provenance survives projection");
		await rendered.click(continueButton(rendered.document)!);
		await until(() => rendered.document.body.textContent!.includes("Teaching after deliberate Continue.") && !continueButton(rendered.document), "manual Continue receives one internal correction");
		assert.equal(fixture.requests(), 4);
		assert.equal(fixture.submissions.length, 3, "no extra recovery POST");
		assert.equal("automatic" in fixture.submissions[2]!, false);
	} finally { t.mock.timers.reset(); await rendered.close(); }
});

test("learn-continue parser preserves automatic provenance and rejects malformed flags", async () => {
	const { parseChatInput } = await import("../src/core/input-events.ts");
	assert.deepEqual(parseChatInput({ type: "learn-continue", responseId: "response", automatic: true }), { type: "learn-continue", responseId: "response", automatic: true });
	assert.deepEqual(parseChatInput({ type: "learn-continue", responseId: "response" }), { type: "learn-continue", responseId: "response" });
	for (const automatic of [false, "true", 1, null]) assert.throws(() => parseChatInput({ type: "learn-continue", responseId: "response", automatic }));
});

for (const failure of ["error", "aborted"] as const) test(`foreground ${failure} never spends an empty terminal recovery`, async () => {
	const fixture = lesson([fauxAssistantMessage([outcome("await-input")], { stopReason: failure, errorMessage: "Synthetic interruption" })]);
	const session = fixture.session();
	await session.send({ type: "text", text: "Explain" });
	assert.equal(fixture.requests(), 1);
	assert.ok(!chatStore.getChat(fixture.chat.id)!.messages.some(message => message.role === "toolResult" && message.toolName === "response_outcome"), "failure never executes hidden terminal call");
	const rendered = await mount(fixture);
	try { assert.equal(fixture.requests(), 1); assert.equal(continueButton(rendered.document), undefined); }
	finally { await rendered.close(); }
});

for (const value of ["continue", "await-input"] as const) test(`owed answer restore can stop at empty ${value} but cannot gain foreground recovery authority`, async () => {
	const fixture = lesson([
		fauxAssistantMessage([fauxToolCall("quiz", quiz, { id: "question" })], { stopReason: "toolUse" }),
		fauxAssistantMessage([outcome(value)], { stopReason: "toolUse" }),
	]);
	await fixture.session().send({ type: "text", text: "Explain" });
	const { newAnswerResult } = await import("../src/core/native-messages.ts");
	const record = chatStore.getChat(fixture.chat.id)!;
	chatStore.saveMessages(fixture.chat.id, [...record.messages, newAnswerResult("question", "quiz", { kind: "quiz", questionText: quiz.question, dontKnow: false, answers: [], answeredAt: new Date().toISOString() })]);
	let rendered = await mount(fixture);
	try {
		await until(() => !!continueButton(rendered.document), "owed reaction stops at empty terminal");
		assert.match(rendered.document.body.textContent!, /Continue when ready/);
		assert.equal(fixture.requests(), 2);
		assert.deepEqual(fixture.submissions.at(-1), { type: "continue" });
	} finally { await rendered.close(); }
	rendered = await mount(fixture);
	try { assert.ok(continueButton(rendered.document)); assert.equal(fixture.requests(), 2); }
	finally { await rendered.close(); }
});


test("an automatic handoff taking the next native boundary receives no corrective instruction", async () => {
	const { buildAbortSteer } = await import("../src/core/contracts/jobs.ts");
	const marker = buildAbortSteer({ id: "queued-job", kind: "visual", toolCallId: "queued-call" });
	const fixture = lesson([
		fauxAssistantMessage([outcome("await-input")], { stopReason: "toolUse" }),
		context => {
			assert.ok(!context.messages.some(message => message.role === "system" && JSON.stringify(message.content).includes("Your last response contained no learner-facing material")), "queued automatic work must not inherit the corrective instruction");
			return fauxAssistantMessage([outcome("complete")], { stopReason: "toolUse" });
		},
	]);
	let queued = false;
	const ack = await handleChatRequest(new Request("http://fixture/api/chat", { method: "POST", body: JSON.stringify({ chatId: fixture.chat.id, input: { type: "text", text: "Explain" } }) }), opts => {
		const agent = fixture.factory!(opts);
		agent.subscribe(event => { if (event.type === "turn_end" && !queued) { queued = true; agent.steer(marker); } });
		return agent;
	});
	assert.equal(ack.status, 200);
	await new Response(runningTurn(fixture.chat.id)!.subscribe()).text();
	assert.equal(fixture.requests(), 2, "queued handoff supplies its ordinary next call, never an extra repair");
	assert.ok(!chatStore.getChat(fixture.chat.id)!.messages.some(message => message.role === "assistant" && message.stopReason === "error"));
});


for (const declaration of ["missing", "invalid"] as const) test(`empty ${declaration} outcome remains manual without schema repair`, async () => {
	const fixture = lesson([fauxAssistantMessage(declaration === "missing" ? [] : [outcome("invalid")], { stopReason: declaration === "missing" ? "stop" : "toolUse" })]);
	const session = fixture.session();
	await session.send({ type: "text", text: "Explain" });
	assert.equal(session.getState().error, null);
	assert.equal(fixture.requests(), 1);
	const rendered = await mount(fixture);
	try { assert.match(rendered.document.body.textContent!, /Continue when ready/); assert.equal(fixture.requests(), 1); }
	finally { await rendered.close(); }
});

for (const value of ["continue", "complete"] as const) test(`a newly admitted background wake has no empty ${value} recovery authority`, async () => {
	const { handleChatInput } = await import("../src/server/chat-handler.ts");
	const { buildAbortSteer } = await import("../src/core/contracts/jobs.ts");
	const fixture = lesson([
		fauxAssistantMessage([fauxText("Earlier teaching."), outcome("await-input")], { stopReason: "toolUse" }),
		fauxAssistantMessage([outcome(value)], { stopReason: "toolUse" }),
	]);
	await fixture.session().send({ type: "text", text: "Explain" });
	const ack = await handleChatInput(fixture.chat.id, { type: "steers", steers: [buildAbortSteer({ id: "background", kind: "visual", toolCallId: "background-call" })] }, opts => {
		assert.equal(opts.recoverEmptyTerminal, false);
		return fixture.factory!(opts);
	});
	assert.equal(ack.status, 200);
	await new Response(runningTurn(fixture.chat.id)!.subscribe()).text();
	assert.equal(fixture.requests(), 2);
	const rendered = await mount(fixture);
	try { assert.match(rendered.document.body.textContent!, /Continue when ready/); assert.equal(fixture.requests(), 2); }
	finally { await rendered.close(); }
});

for (const value of ["continue", "await-input"] as const) test(`reading time starts after recovering empty ${value} and Paused shares the info treatment`, async t => {
	const corrective = Promise.withResolvers<ReturnType<typeof fauxAssistantMessage>>();
	const fixture = lesson([
		fauxAssistantMessage([outcome(value)], { stopReason: "toolUse" }),
		async () => corrective.promise,
		fauxAssistantMessage([fauxText("The deliberate next teaching step."), outcome("complete")], { stopReason: "toolUse" }),
	]);
	const rendered = await mount(fixture);
	t.mock.timers.enable({ apis: ["Date", "setInterval"] });
	try {
		await sendEditor(rendered, "Explain");
		await until(() => fixture.requests() === 2, "one corrective call");
		assert.ok(rendered.document.querySelector('[role="status"][aria-label="Thinking"]'));
		assert.doesNotMatch(rendered.document.body.textContent!, /Continuing in|Continue when ready|Paused/);
		await act(async () => { t.mock.timers.tick(60_000); });
		assert.equal(fixture.requests(), 2);
		await act(async () => { corrective.resolve(fauxAssistantMessage([fauxText("Recovered teaching to read."), outcome("continue")], { stopReason: "toolUse" })); });
		await until(() => rendered.document.body.textContent!.includes("Continuing in 15s"), "full reading interval after corrective work");
		assert.equal(fixture.submissions.length, 1);
		await rendered.click([...rendered.document.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.trim() === "Pause")!);
		const row = continueButton(rendered.document)!.closest('[aria-live="off"]')!;
		assert.match(row.textContent!, /Paused/);
		assertLearnInfoPanel(row);
		await act(async () => { t.mock.timers.tick(60_000); });
		assert.equal(fixture.requests(), 2);
		await rendered.click(continueButton(rendered.document)!);
		await until(() => rendered.document.body.textContent!.includes("The deliberate next teaching step.") && !continueButton(rendered.document), "explicit paused Continue");
		assert.equal(fixture.requests(), 3);
	} finally { corrective.resolve(fauxAssistantMessage("Cleanup")); t.mock.timers.reset(); await rendered.close(); }
});


for (const retry of ["retry", "retry-question"] as const) test(`${retry} does not admit a new learner submission for empty terminal recovery`, async () => {
	const fixture = lesson([
		...(retry === "retry" ? [fauxAssistantMessage([], { stopReason: "error", errorMessage: "Synthetic failed response" })] : []),
		fauxAssistantMessage([outcome("await-input")], { stopReason: "toolUse" }),
	]);
	if (retry === "retry") {
		await fixture.session().send({ type: "text", text: "Explain" });
	} else {
		const record = chatStore.getChat(fixture.chat.id)!;
		chatStore.saveMessages(fixture.chat.id, [...record.messages, { ...fauxAssistantMessage([fauxToolCall("quiz", { question: "Malformed question" }, { id: "malformed" })], { stopReason: "toolUse" }), id: "malformed-response" }]);
	}
	const input = retry === "retry" ? { type: "retry" as const } : { type: "retry-question" as const, messageId: "malformed-response", contentIndex: 0, toolCallId: "malformed" };
	assert.equal(await fixture.session().send(input), true);
	assert.equal(fixture.requests(), retry === "retry" ? 2 : 1);
	const rendered = await mount(fixture);
	try { assert.match(rendered.document.body.textContent!, /Continue when ready/); assert.equal(fixture.requests(), retry === "retry" ? 2 : 1); }
	finally { await rendered.close(); }
});

test("corrective system context does not leak into a later automatic handoff", async () => {
	const { buildAbortSteer } = await import("../src/core/contracts/jobs.ts");
	const file = path.join(scratch, "corrective-read.txt");
	writeFileSync(file, "Technical trace only.");
	const isCorrective = (message: import("@earendil-works/pi-ai").Message) => message.role === "system" && JSON.stringify(message.content).includes("Your last response contained no learner-facing material");
	const fixture = lesson([
		fauxAssistantMessage([outcome("await-input")], { stopReason: "toolUse" }),
		context => {
			assert.ok(context.messages.some(isCorrective));
			return fauxAssistantMessage([fauxToolCall("read", { path: file })], { stopReason: "toolUse" });
		},
		context => {
			assert.ok(!context.messages.some(isCorrective), "internal correction belongs only to the admitted learner input");
			return fauxAssistantMessage([outcome("complete")], { stopReason: "toolUse" });
		},
	]);
	let turns = 0;
	const ack = await handleChatRequest(new Request("http://fixture/api/chat", { method: "POST", body: JSON.stringify({ chatId: fixture.chat.id, input: { type: "text", text: "Explain" } }) }), opts => {
		const agent = fixture.factory!(opts);
		agent.subscribe(event => { if (event.type === "turn_end" && ++turns === 2) agent.steer(buildAbortSteer({ id: "later-job", kind: "visual", toolCallId: "later-call" })); });
		return agent;
	});
	assert.equal(ack.status, 200);
	await new Response(runningTurn(fixture.chat.id)!.subscribe()).text();
	assert.equal(fixture.requests(), 3);
	assert.ok(!chatStore.getChat(fixture.chat.id)!.messages.some(message => message.role === "assistant" && message.stopReason === "error"));
});
