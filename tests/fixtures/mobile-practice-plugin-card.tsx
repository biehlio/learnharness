import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { DockOverlay } from "../../components/chat";
import { Conversation, ConversationContent } from "../../components/ai-elements/conversation";
import { InteractionLayersProvider } from "../../components/interaction-layers";
import { MobileSessionContext } from "../../components/mobile-session";
import { useBrowserPhoneViewport } from "../../components/mobile-viewport";
import { createPluginWindowOwner, PluginsProvider } from "../../components/plugins";
import { ServerEventsProvider } from "../../components/server-events";
import { PluginSubmissionRunner } from "../../components/plugin-submission-runner";
import { finishDictation } from "../../components/dictation";
import type { PluginProblemDraft, PluginQuestionDraft } from "../../components/session-core";
import type { ChatInput, PluginInfo, PluginProblemSnapshot, PluginQuestionSnapshot, PluginSubmissionTarget, PluginSurfaceTarget } from "../../src/core";

// Only external transports are substituted. Real registrations, mounted editors,
// host docks and the shared reservation/finalization runner execute unchanged.
const noop = () => {};
const info: PluginInfo = { id: "fixture", origin: "community", enabled: true, status: "active", revision: "card-test", manifest: {
	apiVersion: 1, id: "fixture", name: "Structured fixture", version: "1.0.0", minAppVersion: "0.3.7", main: "main.js",
} };
window.fetch = async (input, init) => {
	if ((init?.method ?? "GET") !== "GET") throw new Error("Fixture refuses mutation requests");
	const url = String(input);
	if (url === "/api/plugins") return Response.json({ plugins: [info], directory: "/isolated/plugins" });
	if (url === "/api/models") return Response.json({ providers: [], models: [], slots: {} });
	if (url === "/api/settings" || url === "/api/chats/isolated-mobile-card") return Response.json({ settings: {} });
	throw new Error(`Unexpected fixture request: ${url}`);
};
declare global { interface Window {
	practiceCard: { inputs: unknown[]; errors: string[]; mounts: number; active: boolean; setAvailable(value: boolean): void; nextOccurrence(): void;
		hold: boolean; refuse: boolean; release(): void; cancel(): void; };
} }
window.practiceCard = { inputs: [], errors: [], mounts: 0, active: false, setAvailable: noop, nextOccurrence: noop, hold: false, refuse: false, release: noop, cancel: noop };
window.__lhPluginWindow = createPluginWindowOwner({ fetch: window.fetch, pathname: () => "/chat/isolated-mobile-card", navigate: noop,
	async importModule() { return { activate(context) {
		function mount(container: HTMLElement, props: { active: boolean; onChange(value: { status: "ready"; value: { code: string; cases: number[] } }): void }, channel: string) {
			window.practiceCard.mounts++;
			const label = document.createElement("label"); label.textContent = "Implementation";
			const editor = document.createElement("textarea"); editor.setAttribute("aria-label", "Implementation"); editor.dataset.structuredEditor = channel;
			editor.style.cssText = "width:100%;max-width:100%;height:180px;overflow:auto";
			editor.value = "function solve() {\n  return 42;\n}\n".repeat(20);
			label.append(editor); container.append(label);
			const publish = () => props.onChange({ status: "ready", value: { code: editor.value, cases: [2, 4] } });
			editor.addEventListener("input", publish); publish();
			return { update(value: { active: boolean }) { window.practiceCard.active = value.active; editor.disabled = !value.active; }, focus() { editor.focus(); }, dispose() { label.remove(); } };
		}
		context.registerQuestionRenderer({ id: "structured", supportedContractVersions: [1], mountAnswerEditor: (container, props) => mount(container, props, "question") });
		context.registerProblemRenderer({ id: "structured", supportedContractVersions: [1], mountSubmissionEditor: (container, props) => mount(container, props, "problem") });
	} }; },
});
const connect = () => ({ close: noop, onOpen: noop, onEvent: noop });
const router = { bfcacheId: "mobile-card", back: noop, forward: noop, refresh: noop, push: noop, replace: noop, prefetch: noop };
function Fixture() {
	const phone = useBrowserPhoneViewport();
	const [reserve, setReserve] = useState(0), [reading, setReading] = useState("");
	const [available, setAvailable] = useState(true), [generation, setGeneration] = useState(0);
	const [, changed] = useState(0);
	const [runner] = useState(() => new PluginSubmissionRunner(() => changed(value => value + 1)));
	useEffect(() => () => runner.dispose(), [runner]);
	window.practiceCard.setAvailable = setAvailable; window.practiceCard.nextOccurrence = () => setGeneration(value => value + 1); window.practiceCard.cancel = runner.cancel;
	const query = new URLSearchParams(location.search), flow = query.get("flow") ?? "practice", check = query.has("check"), long = query.has("long");
	const statement = "Implement a function that pairs the terms." + (long ? "\n\n" + "Explain the invariant, compare boundary cases, and justify the result. ".repeat(150) : "");
	const occurrence = { messageId: `pose-${generation}`, contentIndex: 0, toolCallId: "card-call", toolName: flow === "question" ? "structured_question" : "structured_problem" };
	const question: PluginQuestionSnapshot = { protocolVersion: 1, pluginId: "fixture", typeId: "structured", label: "Structured question", variant: "teach", questionId: "q-card", contractVersion: 1, occurrence,
		input: { question: statement, payload: {}, nodeId: "node", type: check ? "check" as const : "predict" as const }, questionSchema: { type: "object" }, answerSchema: { type: "object" }, showThinking: true, requiresAnswerRefinement: false };
	const problem: PluginProblemSnapshot = { protocolVersion: 1, pluginId: "fixture", typeId: "structured", label: "Structured problem", problemId: "p-card", contractVersion: 1,
		input: { statement, mode: "composition", modelSolution: "PRIVATE SOLUTION", payload: {} }, problemSchema: { type: "object" }, submissionSchema: { type: "object" }, requiresSubmissionRefinement: false, requiresProcessing: false };
	const [questionDraft] = useState<PluginQuestionDraft>(() => ({ answer: { status: "empty" }, thinking: "", readingThinking: "" }));
	const [problemDraft] = useState<PluginProblemDraft>(() => ({ submission: { status: "empty" }, thinking: "" }));
	const authority = useRef({ available, generation }); authority.current = { available, generation };
	const base = { sessionId: "isolated-mobile-card", sessionKind: flow === "question" ? "teaching" as const : "practice" as const, surfaceTarget: {} as PluginSurfaceTarget };
	const target: PluginSubmissionTarget = flow === "question" ? { ...base, type: "plugin-question-answer", channels: ["answer", "thinking", ...(check ? ["readingThinking" as const] : [])], question }
		: flow === "problem" ? { ...base, type: "plugin-problem-submission", channels: ["submission", "thinking"], problem: { ...problem, occurrence, statement } }
		: { ...base, type: "thinking", channels: ["content"], problem: { occurrence, statement } };
	const prepare = async (capture: () => string | ChatInput, isCurrent: () => boolean, accepted = noop) => {
		const admitted = generation;
		const attempt = runner.begin(target, [], () => isCurrent() && authority.current.available && authority.current.generation === admitted);
		if (!attempt) return false;
		try {
			const input = await attempt.finalize(async () => {
				await finishDictation();
				if (window.practiceCard.hold) await new Promise<void>(resolve => { window.practiceCard.release = resolve; });
				return capture();
			});
			const prepared = await attempt.prepare(typeof input === "string" ? { type: "thinking", content: { text: input, images: [] } }
				: input.type === "plugin-question-answer" ? { type: input.type, answer: input.answer, answerImages: [], thinking: { text: input.thinking ?? "", images: [] }, readingThinking: { text: input.readingThinking ?? "", images: [] } }
				: input.type === "plugin-problem-submission" ? { type: input.type, submission: input.submission, submissionImages: [], thinking: { text: input.thinking ?? "", images: [] } }
				: (() => { throw new Error("Unexpected fixture submission"); })(), []);
			if (!prepared) return false;
			attempt.deliver();
			if (window.practiceCard.refuse) return false;
			window.practiceCard.inputs.push(prepared.type === "thinking" ? prepared.content.text
				: prepared.type === "plugin-question-answer" ? { type: prepared.type, questionId: question.questionId, occurrence, answer: prepared.answer, thinking: prepared.thinking.text, ...(check ? { readingThinking: prepared.readingThinking.text } : {}) }
				: prepared.type === "plugin-problem-submission" ? { type: prepared.type, problemId: problem.problemId, occurrence, submission: prepared.submission, thinking: prepared.thinking.text } : null);
			accepted(); attempt.accepted(); return true;
		} catch (error) { window.practiceCard.errors.push(String(error)); return false; }
		finally { attempt.refused(); }
	};
	const practice = flow === "question" ? null : { toolCallId: occurrence.toolCallId, input: { statement } };
	return <MobileSessionContext.Provider value={phone ? { questionHost: null } : null}>
		<div style={{ height: "100dvh", position: "relative", display: "flex", flexDirection: "column" }}>
			<Conversation initial="instant" resize="instant" style={{ minHeight: 0, height: "100%" }}>
				<ConversationContent><h1>Synthetic Practice/plugin lesson</h1>
					{Array.from({ length: 30 }, (_, index) => <p key={index}>Earlier lesson passage {index + 1}. Review the evidence and boundary conditions before submitting.</p>)}
					<div data-testid="dock-spacer" style={{ height: reserve, flexShrink: 0 }} />
				</ConversationContent>
				<DockOverlay pending={null} onPrepareBuiltin={noop} onBuiltinPendingInput={() => false}
					onPrepareThinking={(capture, clear) => { void prepare(capture, () => true, () => clear(capture())); }} pendingThinkingInput={false}
					onPreparePluginQuestion={(capture, valid) => prepare(capture, valid)} preparing={runner.occupied} preparationStatus={null}
					pluginQuestion={flow === "question" ? question : undefined} pluginDraft={questionDraft} pluginAvailable={available} pluginReady reconciliation="ready" onRetrySync={noop}
					onPluginMicAvailable={noop} onPluginSend={async () => { throw new Error("Must use host preparation"); }} onPluginDismiss={async () => {}} unreadablePlugin={false} onSaveQuestionDraft={noop}
					practice={practice} pluginPractice={flow === "problem" ? { snapshot: problem, occurrence, chatId: "isolated-mobile-card", draft: problemDraft, ready: true, available, reconciliation: "ready", preparing: runner.occupied,
						send: async () => { throw new Error("Must use host preparation"); }, prepareSubmission: (capture, valid, accepted) => prepare(capture, valid, accepted) } : undefined}
					compactionRunning={false} onSubmitThinking={noop} requiresReveal={flow === "question" && check} readingThinking={reading} readingThinkingRevision={0}
					onReadingThinking={value => { questionDraft.readingThinking = value; setReading(value); }} phase="teach" turns={[]} contextTokens={null} cliContextWindow={null} composer={null}
					onSubmitAnswer={noop} chatId="isolated-mobile-card" onModelChange={noop} onReserve={setReserve} onOpenPlan={noop} queuedSteers={[]} />
			</Conversation>
		</div>
	</MobileSessionContext.Provider>;
}
createRoot(document.getElementById("root")!).render(<AppRouterContext.Provider value={router}><ServerEventsProvider connect={connect}><PluginsProvider><InteractionLayersProvider><Fixture /></InteractionLayersProvider></PluginsProvider></ServerEventsProvider></AppRouterContext.Provider>);
