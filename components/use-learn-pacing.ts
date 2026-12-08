"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { ChatInput, LearnResponseState } from "@/src/core";

/** Browser-only reading time. Permission and duplicate admission still belong
 * to the response-fenced session input, not to this clock. Never persisted. */
export function useLearnPacing({ response, allowed, active, error, finishedResponseId, send }: {
	response: LearnResponseState | undefined;
	allowed: boolean;
	active: boolean;
	error: boolean;
	finishedResponseId: string | undefined;
	send: (input: ChatInput) => Promise<boolean>;
}) {
	const seen = useRef<string | undefined>(undefined);
	// Reopening/reattaching never grants timed advancement. A deliberate
	// learner input (or Continue) opens pacing for subsequent responses.
	const paused = useRef(true);
	const generation = useRef(0);
	const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
	const [countdown, setCountdown] = useState<{ responseId: string; seconds: number }>();
	const live = useRef({ response, allowed, active });
	live.current = { response, allowed, active };
	const visible = () => document.visibilityState !== "hidden";
	const cancel = useCallback(() => {
		generation.current++;
		clearInterval(timer.current);
		timer.current = undefined;
		setCountdown(undefined);
	}, []);
	const pause = useCallback(() => { paused.current = true; cancel(); }, [cancel]);
	const deliberate = useCallback(() => { paused.current = false; cancel(); }, [cancel]);
	const advance = useCallback((automatic?: true) => {
		const current = live.current;
		cancel();
		if (!current.allowed || !current.active || !visible() || !current.response ||
			(current.response.outcome !== undefined && current.response.outcome !== "continue")) return;
		seen.current = current.response.responseId;
		paused.current = false;
		void send({ type: "learn-continue", responseId: current.response.responseId, ...(automatic ? { automatic } : {}) });
	}, [cancel, send]);

	useLayoutEffect(() => {
		const onVisibility = () => { if (!visible()) pause(); };
		document.addEventListener("visibilitychange", onVisibility);
		window.addEventListener("pagehide", pause);
		onVisibility();
		return () => {
			document.removeEventListener("visibilitychange", onVisibility);
			window.removeEventListener("pagehide", pause);
			// A callback already queued before clearInterval must also be inert.
			paused.current = true;
			generation.current++;
			clearInterval(timer.current);
			timer.current = undefined;
		};
	}, [pause]);

	useLayoutEffect(() => {
		if (!active || error) pause();
		// Any authority/lifecycle transition retires the old interval, even
		// if the newly adopted response cannot itself authorize a countdown.
		cancel();
		if (!allowed || !active || !visible()) return;
		if (!response || response.responseId !== finishedResponseId || seen.current === response.responseId) return;
		seen.current = response.responseId;
		if (response.outcome !== "continue" || paused.current) return;
		const token = generation.current;
		const responseId = response.responseId;
		const deadline = Date.now() + 15_000;
		setCountdown({ responseId, seconds: 15 });
		timer.current = setInterval(() => {
			if (token !== generation.current) return;
			const current = live.current;
			if (!visible() || !current.active) { pause(); return; }
			if (!current.allowed || current.response?.responseId !== responseId || current.response.outcome !== "continue") { cancel(); return; }
			const seconds = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
			if (seconds === 0) advance(true);
			else setCountdown({ responseId, seconds });
		}, 1000);
	}, [response?.responseId, response?.outcome, finishedResponseId, allowed, active, error, advance, pause, cancel]);

	return { seconds: allowed && countdown?.responseId === response?.responseId ? countdown?.seconds : undefined, pause, advance: () => advance(), deliberate, cancel };
}
