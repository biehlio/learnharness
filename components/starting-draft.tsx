"use client";

import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { SessionStarter } from "./start-session";

/** Resolved knowledge as the learner saw it when selecting. */
export type DraftPick = { id: string; name: string; statement: string };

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
	return { text, textRef, applyText, picks, picksRef, applyPicks, starterRef, startingRef, busy, setBusy };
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
