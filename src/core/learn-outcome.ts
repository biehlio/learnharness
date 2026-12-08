import { Type } from "typebox";
import { healEncodedArguments } from "./argument-heal.ts";
import type { LhMessage } from "./native-messages.ts";
import { readPluginQuestionMessageAnnotation } from "./plugin-questions.ts";
import { activeProblemOf, hasUnresolvedQuestion, isSideQuestionMarker, nativeInputCause, needsContinuation, RESPONSE_OUTCOME_TOOL } from "./native-messages.ts";
import { projectView, type LhViewPart } from "./view.ts";
import { isSubagentFailure, type SubagentArtifactData, type ResearchResult, type PdfResult } from "./contracts/jobs.ts";
import type { PluginBackgroundResult } from "./plugin-workers.ts";

export { RESPONSE_OUTCOME_TOOL } from "./native-messages.ts";
export type LearnResponseOutcome = "continue" | "await-input" | "complete";
export const learnResponseOutcomeInputSchema = Type.Object({ outcome: Type.Union([Type.Literal("continue"), Type.Literal("await-input"), Type.Literal("complete")]) });
export interface LearnResponseState {
	responseId: string;
	/** Missing, invalid, or incomplete terminal metadata retains manual fallback. */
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
	const response = settledLearnResponseState(record);
	if (!response) return undefined;
	return isEmptyTerminal(record, response) ? { responseId: response.responseId } : response;
}

/** Same whole-reply eligibility as manual fallback, before hiding an empty stop.
 * Only the server's fresh-submission admission may authorize recovery. */
export function emptyTerminalLearnResponse(record: readonly LhMessage[]): boolean {
	const response = settledLearnResponseState(record);
	return !!response && isEmptyTerminal(record, response);
}

function isEmptyTerminal(record: readonly LhMessage[], response: LearnResponseState): boolean {
	return (response.outcome === "continue" || response.outcome === "await-input" || response.outcome === "complete") && !replyHasLearnerMaterial(record);
}

function settledLearnResponseState(record: readonly LhMessage[]): LearnResponseState | undefined {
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

function replyHasLearnerMaterial(record: readonly LhMessage[]): boolean {
	// One application reply can span several model/tool steps. Only a new
	// learner/automatic input fences it, not the latest assistant message.
	const inputAt = record.findLastIndex((message, index) => {
		const cause = nativeInputCause(message, record.slice(0, index));
		return cause === "learner" || cause === "automatic";
	});
	// An automatic delivery may itself carry the new learner artifact. Include
	// that marker, but never credit a learner's own input or an earlier reply.
	const input = record[inputAt];
	const reply = record.slice(input?.role === "custom" && input.customType === "subagent-steer" ? inputAt : inputAt + 1);
	return projectView(reply).some(message => message.parts.some(part =>
		(message.role === "assistant" || part.type !== "text") && isLearnerMaterial(part)));
}

/** Count delivered lesson material, not reasoning, raw tool traces, or job
 * dispatch/status acknowledgments. Projection owns successful output calls
 * and plan-block placement, so server admission agrees with the transcript. */
function isLearnerMaterial(part: LhViewPart): boolean {
	if (part.type === "text") return !!part.text?.trim();
	if (part.type === "data-plan-block") return true;
	if (part.type === "tool-show_image") return part.state === "output-available" && !part.result?.isError;
	if (part.type !== "data-subagent-artifact") return false;
	const artifact = part.data as SubagentArtifactData | undefined;
	if (!artifact?.result || typeof artifact.result !== "object") return false;
	switch (artifact.kind) {
		case "visual": return "svg" in artifact.result && typeof artifact.result.svg === "string" && !!artifact.result.svg.trim();
		case "demo": return "html" in artifact.result && typeof artifact.result.html === "string" && !!artifact.result.html.trim() && "title" in artifact.result && typeof artifact.result.title === "string";
		case "research": {
			const result = artifact.result as ResearchResult;
			return typeof result.brief === "string" && !!result.brief.trim() && Array.isArray(result.sources) && !isSubagentFailure("research", result);
		}
		case "pdf": {
			const result = artifact.result as PdfResult;
			return typeof result.brief === "string" && !!result.brief.trim() && !isSubagentFailure("pdf", result);
		}
		case "plugin": {
			const result = artifact.result as PluginBackgroundResult;
			return result.outcome?.status === "succeeded" && typeof result.text === "string" && !!result.text.trim();
		}
		default: return false;
	}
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
