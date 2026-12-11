import { CONFIDENCE_STOPS, type QuestionDraft, type PluginQuestionAnswerState } from "../src/core";
import type { PluginQuestionDraft, PluginProblemDraft } from "./session-core";
import { controlledPluginAnswer } from "./plugin-question-editor";

type EditableSessionDraft = QuestionDraft | PluginQuestionDraft | PluginProblemDraft | { thinking: string };
const editedDrafts = new WeakSet<EditableSessionDraft>();
export function markDraftEdited(draft: EditableSessionDraft): void { editedDrafts.add(draft); }
export function draftWasEdited(draft: EditableSessionDraft | undefined): boolean { return !!draft && editedDrafts.has(draft); }

/** Renderer mount/default publications are not learner edits. Observe the
 * existing editor's input/interaction events, never change its authoring API. */
export function trackDraftEditorEdits(container: HTMLElement, draft: EditableSessionDraft): () => void {
	let interacting = false;
	for (const event of ["input", "change"]) container.addEventListener(event, () => markDraftEdited(draft), true);
	for (const event of ["pointerdown", "click", "keydown"]) container.addEventListener(event, () => {
		interacting = true;
		queueMicrotask(() => { interacting = false; });
	}, true);
	return () => { if (interacting) markDraftEdited(draft); };
}

/** Data only, scoped to this tab and session. Storage failures never own a draft. */
export class SessionDraftStorage {
	private readonly key: string;
	constructor(private storage: Pick<Storage, "getItem" | "setItem">, chatId: string) {
		this.key = `lh:pending-drafts:1:${chatId}`;
	}
	read(): Map<string, unknown> {
		try {
			const value: unknown = JSON.parse(this.storage.getItem(this.key) ?? "null");
			if (!Array.isArray(value) || !value.every(entry => Array.isArray(entry) && entry.length === 2 && typeof entry[0] === "string")) return new Map();
			return new Map(value);
		} catch { return new Map(); }
	}
	write(entries: [string, unknown][]): void {
		try { this.storage.setItem(this.key, JSON.stringify(entries, (_key, value) => value instanceof Set ? [...value] : value)); }
		catch { /* Disabled storage, quota, or non-serializable plugin data: keep memory. */ }
	}
}

export function recoveredPluginProblemDraft(value: unknown): PluginProblemDraft | undefined {
	if (!value || typeof value !== "object") return;
	const d = value as Record<string, unknown>;
	if (typeof d.thinking !== "string") return;
	try { return { submission: controlledPluginAnswer(d.submission as PluginQuestionAnswerState), thinking: d.thinking }; }
	catch { return; }
}

export function recoveredPluginQuestionDraft(value: unknown): PluginQuestionDraft | undefined {
	if (!value || typeof value !== "object") return;
	const d = value as Record<string, unknown>;
	if (typeof d.thinking !== "string" || typeof d.readingThinking !== "string") return;
	try { return { answer: controlledPluginAnswer(d.answer as PluginQuestionAnswerState), thinking: d.thinking, readingThinking: d.readingThinking }; }
	catch { return; }
}

export function recoveredQuestionDraft(value: unknown, optionCount: number): QuestionDraft | undefined {
	if (!value || typeof value !== "object") return;
	const { form, readingThinking } = value as Record<string, unknown>;
	if (readingThinking !== undefined && typeof readingThinking !== "string") return;
	if (form === undefined) return { readingThinking };
	if (!form || typeof form !== "object") return;
	const f = form as Record<string, unknown>, selection = f.selection as Record<string, unknown> | undefined;
	if (!selection || !Array.isArray(selection.selected) || !selection.selected.every(i => Number.isInteger(i) && i >= 0 && i < optionCount)
		|| typeof selection.otherSelected !== "boolean" || typeof selection.dontKnow !== "boolean"
		|| typeof f.thinking !== "string" || typeof f.other !== "string" || typeof f.text !== "string"
		|| !Number.isInteger(f.confidenceIndex) || (f.confidenceIndex as number) < 0 || (f.confidenceIndex as number) >= CONFIDENCE_STOPS.length
		|| (f.browsedIndex !== undefined && (!Number.isInteger(f.browsedIndex) || (f.browsedIndex as number) < 0 || (f.browsedIndex as number) >= Math.max(1, optionCount)))) return;
	return { readingThinking, form: { selection: { selected: new Set(selection.selected), otherSelected: selection.otherSelected, dontKnow: selection.dontKnow },
		thinking: f.thinking, other: f.other, text: f.text, confidenceIndex: f.confidenceIndex as number, browsedIndex: f.browsedIndex as number | undefined } };
}
