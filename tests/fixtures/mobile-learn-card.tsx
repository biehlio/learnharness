import { useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { DockOverlay } from "../../components/chat";
import { Conversation, ConversationContent } from "../../components/ai-elements/conversation";
import { InteractionLayersProvider } from "../../components/interaction-layers";
import { MobileSessionContext } from "../../components/mobile-session";
import { useBrowserPhoneViewport } from "../../components/mobile-viewport";
import { useChatSession } from "../../components/session";
import { pendingQuestionOf, newAnswerResult, buildAnswer, type LhMessage, type QuestionAnswerData } from "../../src/core";

declare global { interface Window { cardAnswers: QuestionAnswerData[]; } }
window.cardAnswers = [];
let canonical: LhMessage[] = [];
const fixtureSessionId = new URLSearchParams(location.search).has("recovery") ? "isolated-mobile-card" : `isolated-mobile-card-${Date.now()}`;
// Only external HTTP is substituted; the real overlay, inputs, carousel, confidence,
// answer capture, and answer construction run unchanged. The submission seam
// collects results without a backend; dictation/runner guards have focused tests.
window.fetch = async (input, init) => {
	if ((init?.method ?? "GET") !== "GET") {
		if (new URLSearchParams(location.search).has("recovery")) return new Response("request refused", { status: 500 });
		throw new Error("Fixture refuses mutation requests");
	}
	const url = String(input);
	if (url === "/api/models") return Response.json({ providers: [], models: [], slots: {} });
	if (url === "/api/settings") return Response.json({ settings: {} });
	if (url.startsWith("/api/chats/")) return Response.json({ messages: canonical, turnInFlight: false });
	throw new Error(`Unexpected fixture request: ${url}`);
};
const noop = () => {};
const labels = ["Keep the promise while updating the plan to account for new evidence.", "Ignore the new evidence because the original plan cannot change.", "Abandon responsibility because the outcome is uncertain."];
function Fixture() {
	const phone = useBrowserPhoneViewport();
	const [reserve, setReserve] = useState(0);
	const [reading, setReading] = useState("");
	const query = new URLSearchParams(location.search);
	const check = query.has("check");
	const preference = query.has("preference");
	const multi = query.has("multi");
	const long = query.has("long");
	const input = preference ? { question: "Which approach do you prefer?", options: labels.map(label => ({ label })), multiSelect: multi } : {
		question: (query.has("changed") ? "Changed question input?" : "What should you do when the evidence changes?") + (long ? "\n\n" + "Consider the costs, the available evidence, and your responsibility to others. ".repeat(100) : ""),
		type: check ? "check" : "predict", multiSelect: multi,
		options: labels.map((label, index) => ({ label, value: String(index) })), correctAnswer: "0", explanation: labels[0],
	};
	const tool = preference ? "ask_user_question" : "quiz";
	canonical = [{ id: query.has("occurrence") ? "another-lesson" : "lesson", role: "assistant", content: [{ type: "toolCall", id: "mobile-card", name: tool, arguments: input }], stopReason: "toolUse", timestamp: 1 }] as unknown as LhMessage[];
	if (query.has("resolved")) canonical.push(newAnswerResult("mobile-card", tool, { kind: "quiz", dontKnow: true, answers: [] } as unknown as QuestionAnswerData));
	const session = useChatSession({ chatId: query.has("session") ? "other-session" : fixtureSessionId, initialMessages: canonical });
	const pending = pendingQuestionOf(session.canonicalMessages);
	useLayoutEffect(() => { setReading(pending ? session.questionDraft(pending.key)?.readingThinking ?? "" : ""); }, [session.draftRecoveryVersion]);
	return <InteractionLayersProvider><MobileSessionContext.Provider value={phone ? { questionHost: null } : null}>
		<div style={{ height: "100dvh", position: "relative", display: "flex", flexDirection: "column" }}>
			<Conversation initial="instant" resize="instant" style={{ minHeight: 0, height: "100%" }}>
				<ConversationContent>
					<h1>Synthetic Learn lesson</h1>
					{Array.from({ length: 30 }, (_, index) => <p key={index}>Lesson passage {index + 1}. Earlier teaching stays readable while you consider the next question.</p>)}
					<div data-testid="dock-spacer" style={{ height: reserve, flexShrink: 0 }} />
				</ConversationContent>
				<DockOverlay key={session.draftRecoveryVersion} pending={pending} initialQuestionDraft={pending ? session.questionDraft(pending.key)?.form : undefined} onPrepareBuiltin={capture => {
					if (!capture.isCurrent() || !pending) return;
					const answer = buildAnswer(capture.question, capture.capture(), pending.tool);
					window.cardAnswers.push(answer);
					if (query.has("recovery")) void session.send({ type: "answer", toolCallId: pending.toolCallId, answer }, undefined, pending.key);
				}} onBuiltinPendingInput={() => false}
					onPrepareThinking={noop} pendingThinkingInput={false} onPreparePluginQuestion={async () => false} preparing={false} preparationStatus={null}
					pluginAvailable={false} pluginReady={false} onPluginMicAvailable={noop} onPluginSend={async () => false} onPluginDismiss={async () => {}}
					unreadablePlugin={false} reconciliation="ready" onRetrySync={noop} onSaveQuestionDraft={form => { if (pending) session.saveQuestionDraft(pending.key, { form }); }}
					practice={null} compactionRunning={false} onSubmitThinking={noop} requiresReveal={check} readingThinking={reading} readingThinkingRevision={0}
					onReadingThinking={value => { setReading(value); if (pending) session.saveQuestionDraft(pending.key, { readingThinking: value }); }} phase="teach" turns={[]} contextTokens={null} cliContextWindow={null} composer={null}
					onSubmitAnswer={answer => window.cardAnswers.push(answer)} chatId="isolated-mobile-card" onModelChange={noop} onReserve={setReserve} onOpenPlan={noop} queuedSteers={[]} />
			</Conversation>
		</div>
	</MobileSessionContext.Provider></InteractionLayersProvider>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
