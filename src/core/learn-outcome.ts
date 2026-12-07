import { Type } from "typebox";
import { healEncodedArguments } from "./argument-heal.ts";
import type { LhMessage } from "./native-messages.ts";
import { readPluginQuestionMessageAnnotation } from "./plugin-questions.ts";
import { activeProblemOf, hasUnresolvedQuestion, isSideQuestionMarker, nativeInputCause, needsContinuation, RESPONSE_OUTCOME_TOOL } from "./native-messages.ts";

export { RESPONSE_OUTCOME_TOOL } from "./native-messages.ts";
export type LearnResponseOutcome = "continue" | "await-input" | "complete";
export const learnResponseOutcomeInputSchema = Type.Object({ outcome: Type.Union([Type.Literal("continue"), Type.Literal("await-input"), Type.Literal("complete")]) });
export interface LearnResponseState {
	responseId: string;
	/** Missing/invalid metadata deliberately retains the manual fallback. */
	outcome?: LearnResponseOutcome;
}

export function parseLearnResponseOutcome(value: unknown): LearnResponseOutcome | undefined {
	// Native history retains raw arguments; mirror the execution-boundary heal.
	const healed = healEncodedArguments({ outcome: value }, learnResponseOutcomeInputSchema) as { outcome: unknown };
	return healed.outcome === "continue" || healed.outcome === "await-input" || healed.outcome === "complete" ? healed.outcome : undefined;
}

/** Authority belongs only to the latest settled native response, never to a
 * previous outcome or a grouped display message. Callers also gate on liveness,
 * reconciliation and transient errors, which are not facts in saved history. */
export function learnResponseState(record: readonly LhMessage[]): LearnResponseState | undefined {
	if (hasUnresolvedQuestion(record) || activeProblemOf(record) || needsContinuation(record)) return undefined;
	const messages = record.filter(message => !(message.role === "custom" &&
		(message.customType === "plan-block" || message.customType === "compaction" || isSideQuestionMarker(message))));
	const index = messages.findLastIndex(message => message.role === "assistant");
	const response = messages[index];
	if (!response || response.role !== "assistant" || !["stop", "toolUse", "length"].includes(response.stopReason)) return undefined;
	const calls = response.content.filter(block => block.type === "toolCall");
	const results = messages.slice(index + 1);
	if (results.some(result => result.role !== "toolResult" || nativeInputCause(result, messages.slice(0, messages.indexOf(result))) !== "neutral")) return undefined;
	// Unknown unfinished work and ordinary tool failures cannot become a go-ahead.
	if (calls.some(call => call.name !== RESPONSE_OUTCOME_TOOL && !results.some(result => result.role === "toolResult" && result.toolCallId === call.id && result.toolName === call.name)) ||
		results.some(result => result.role === "toolResult" && result.isError && result.toolName !== RESPONSE_OUTCOME_TOOL)) return undefined;
	if (initialPlanAwaitsReply(messages)) return undefined;
	const declarations = calls.filter(call => call.name === RESPONSE_OUTCOME_TOOL);
	let outcome: LearnResponseOutcome | undefined;
	if (declarations.length === 1) {
		const call = declarations[0]!;
		const result = results.find(result => result.role === "toolResult" && result.toolCallId === call.id && result.toolName === RESPONSE_OUTCOME_TOOL);
		const declared = parseLearnResponseOutcome(call.arguments?.outcome);
		if (result?.role === "toolResult" && !result.isError && declared && (result.details as { outcome?: unknown } | null)?.outcome === declared) outcome = declared;
	}
	return { responseId: response.id, ...(outcome ? { outcome } : {}) };
}

/** Historical initial plan presentations have a known decision even without
 * outcome metadata. Saving a tree isn't acceptance; a learner reply is needed. */
function initialPlanAwaitsReply(messages: readonly LhMessage[]): boolean {
	const planAt = messages.findLastIndex(message => message.role === "toolResult" && message.toolName === "plan_init" && !message.isError && (message.details as { ok?: unknown } | null)?.ok === true);
	if (planAt < 0) return false;
	const alreadyTeaching = messages.slice(0, planAt).some(message => message.role === "assistant" &&
		message.content.some((block, contentIndex) => {
			const annotation = readPluginQuestionMessageAnnotation(message, contentIndex);
			if (annotation.status !== "absent") return annotation.status === "posed" && annotation.snapshot.variant === "teach" && typeof annotation.snapshot.input.nodeId === "string";
			return block.type === "toolCall" && (block.name === "quiz" || block.name === "explain") && typeof block.arguments?.nodeId === "string";
		}));
	const learnerReplied = messages.slice(planAt + 1).some((message, offset) => nativeInputCause(message, messages.slice(0, planAt + 1 + offset)) === "learner");
	return !alreadyTeaching && !learnerReplied;
}
