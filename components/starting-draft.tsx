"use client";

import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { SessionStarter } from "./start-session";

/** Resolved knowledge as the learner saw it when selecting. */
export type DraftPick = { id: string; name: string; statement: string };

/**
 * Create, safely hand over the full opening text, then return a short
 * /chat/<id> target. Storage/creation failures leave the caller's draft
 * intact. The shared draft's starter reuses an already-created session on an
 * unchanged retry. The server stamps settings at birth; no settings PUT.
 */
export async function startDraftSession(
	text: string,
	fetchLike: typeof fetch,
	mode?: "practice",
	picks?: readonly DraftPick[],
	starter = new SessionStarter(),
	settingsIdentity?: string,
): Promise<string | null> {
	const t = text.trim();
	if (!t) return null;
	return starter.start(
		{
			title: t,
			...(mode === "practice" ? { kind: "practice" as const } : {}),
			...(mode === "practice" && picks && picks.length > 0 ? { graphContext: { propositions: picks } } : {}),
		},
		fetchLike,
		settingsIdentity,
	);
}

function useDraftState() {
	const [text, setText] = useState("");
	// Dictation can finish and send before React renders its final text.
	const textRef = useRef("");
	const applyText = useCallback((value: string) => {
		textRef.current = value;
		setText(value);
	}, []);
	const [picks, setPicks] = useState<DraftPick[]>([]);
	const picksRef = useRef<DraftPick[]>([]);
	const applyPicks = useCallback((value: DraftPick[]) => {
		picksRef.current = value;
		setPicks(value);
	}, []);
	// Retry identity and the in-flight guard must survive the same navigation
	// as their draft, including leaving while creation is still pending.
	const starterRef = useRef(new SessionStarter());
	const startingRef = useRef(false);
	const [busy, setBusy] = useState(false);
	const canStartSession = useCallback(() => !!textRef.current.trim() && !startingRef.current, []);
	const startSession = useCallback(async (
		mode: "practice" | undefined,
		settingsIdentity: string | undefined,
		onStarted: (target: string) => void,
	) => {
		if (!canStartSession()) return;
		startingRef.current = true;
		setBusy(true);
		try {
			const target = await startDraftSession(textRef.current, fetch, mode, picksRef.current, starterRef.current, settingsIdentity);
			if (target) {
				onStarted(target);
				applyText("");
				applyPicks([]);
				starterRef.current = new SessionStarter();
			}
		} finally {
			startingRef.current = false;
			setBusy(false);
		}
	}, [canStartSession, applyText, applyPicks]);
	return { text, applyText, picks, applyPicks, busy, canStartSession, startSession };
}

const StartingDraftContext = createContext<ReturnType<typeof useDraftState> | null>(null);

/** One unfinished opening per window. Layout lifetime survives client navigation,
 * but never writes unfinished content to opening-delivery storage. */
export function StartingDraftProvider({ children }: { children: ReactNode }) {
	const draft = useDraftState();
	return <StartingDraftContext.Provider value={draft}>{children}</StartingDraftContext.Provider>;
}

export function useStartingDraft() {
	const draft = useContext(StartingDraftContext);
	if (!draft) throw new Error("Starting flow requires StartingDraftProvider");
	return draft;
}
