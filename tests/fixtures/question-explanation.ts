// Audit AI-03, captured on prototype/mobile-answer-card at e6f8b82.
// Exact quoted options/explanation and authored order recovered from optionOrder.
// The audit preserves only the question prefix; values and role metadata are
// fixture identifiers, not a claim to reproduce the full saved tool call.
export const auditedPositionalExplanation = "The first question tests the judgment inside the thought: whether his belief is the measure of your conduct.";
export const judgmentAnswer = "Does his refusal to believe me show that I handled this badly?";
export const stoicismQuestion = {
	type: "check" as const,
	nodeId: "judgment",
	question: "While you still feel angry…",
	options: [
		{ label: judgmentAnswer, value: "judgment" },
		{ label: "Can I keep my voice steady enough that nobody notices I’m upset?", value: "voice" },
		{ label: "Can I make the anger disappear before I decide what to say?", value: "anger" },
	],
	explanation: '“Does his refusal to believe me show that I handled this badly?” tests the judgment inside the thought: whether his belief is the measure of your conduct. His refusal does not establish that you acted badly; hiding or eliminating anger does not examine that judgment.',
	correctAnswer: "judgment",
};

export const stoicismDisplayOrders = [
	{ toolCallId: "q16-6", order: { A: 2, B: 3, C: 1 }, correctLetter: "C", correctIndex: 3 },
	{ toolCallId: "q16-4", order: { A: 2, B: 1, C: 3 }, correctLetter: "B", correctIndex: 2 },
	{ toolCallId: "q16-0", order: { A: 1, B: 3, C: 2 }, correctLetter: "A", correctIndex: 1 },
];
