import { Type } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { RESPONSE_OUTCOME_TOOL } from "../../core/learn-outcome.ts";

const parameters = Type.Object({ outcome: Type.Union([Type.Literal("continue"), Type.Literal("await-input"), Type.Literal("complete")]) });

/** A terminating native result, not a question placeholder or a new model turn. */
export const responseOutcomeTool: AgentTool<typeof parameters> = {
	name: RESPONSE_OUTCOME_TOOL,
	label: RESPONSE_OUTCOME_TOOL,
	description: "Record the outcome of this Learn response and end it. continue permits the next teaching step; await-input waits for the learner's answer or decision; complete ends the lesson until a new learner message. Include this call with the response it describes, including any question calls. It does not answer or dismiss questions.",
	parameters,
	executionMode: "sequential",
	execute: async (_id, input) => ({ content: [{ type: "text", text: `Response outcome: ${input.outcome}` }], details: { outcome: input.outcome }, terminate: true }),
};
