"use client";

import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { useStickToBottomContext } from "use-stick-to-bottom";
import type { LhViewMessage } from "@/src/core";

const readingControllers = new WeakMap<HTMLElement, {
	capture: () => void;
	reveal: (target: HTMLElement) => void;
	following: () => boolean;
}>();

/** Anchoring a response deliberately stops bottom-following. That is not the
 * same as the learner leaving for history; question arrival needs this intent. */
export function isFollowingReadingPosition(scroll: HTMLElement): boolean | null {
	return readingControllers.get(scroll)?.following() ?? null;
}

/** Move AND acknowledge the new anchor before queued resize/chunk callbacks. */
export function jumpToLatestReadingPosition(scroll: HTMLElement) {
	scroll.scrollTo({ top: scroll.scrollHeight, behavior: "instant" });
	readingControllers.get(scroll)?.capture();
}

/** Called after the expanded question's portal has committed. The reading
 * controller must acknowledge this jump or a queued resize restores the lesson. */
export function revealQuestionReadingPosition(scroll: HTMLElement, question: HTMLElement) {
	const controller = readingControllers.get(scroll);
	if (controller) controller.reveal(question);
	else scroll.scrollTop += question.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
}

/** Responses begin at their FIRST prose on desktop and mobile. Streaming and
 * footer geometry preserve the paragraph being read, not the response's tail.
 * Reading older history opts out of the next automatic response jump. */
export function MobileReadingPosition({ enabled, busy, activePartId, transcript }: { enabled: boolean; busy: boolean; activePartId?: string; transcript: readonly LhViewMessage[] }) {
	const { scrollRef, contentRef, stopScroll } = useStickToBottomContext();
	const wasBusy = useRef(false);
	const anchor = useRef<HTMLElement | null>(null);
	const responseId = useRef<string | null>(null);
	const following = useRef(true);
	const reading = useRef<{ node: HTMLElement; index: number; text: string | null; top: number } | null>(null);
	const contentRevision = transcript.map(message => `${message.id}:${message.parts.map(part =>
		part.type === "text" ? `${part.id}:${part.text?.length ?? 0}` : `${part.type}:${"state" in part ? part.state : ""}`,
	).join(",")}`).join(";");
	const fitTail = useCallback(() => {
		const scroll = scrollRef.current;
		const passage = anchor.current;
		const tail = scroll?.querySelector<HTMLElement>('[data-testid="dock-spacer"]');
		if (!scroll || !passage?.isConnected || !tail) return;
		const afterStart = tail.getBoundingClientRect().top - passage.getBoundingClientRect().top;
		const height = `${Math.max(0, Math.ceil(scroll.clientHeight - afterStart))}px`;
		if (scroll.style.getPropertyValue("--lh-reading-tail") !== height) scroll.style.setProperty("--lh-reading-tail", height);
	}, [scrollRef]);
	const captureReading = useCallback(() => {
		const scroll = scrollRef.current;
		if (!scroll) return;
		const paragraphs = [...scroll.querySelectorAll<HTMLElement>(".lh-source-passage p, [data-question-part] p")];
		const viewport = scroll.getBoundingClientRect();
		const index = paragraphs.findIndex(node => { const box = node.getBoundingClientRect(); return box.bottom > viewport.top && box.top < viewport.bottom; });
		const node = paragraphs[index];
		reading.current = node ? { node, index, text: node.textContent, top: node.getBoundingClientRect().top } : null;
	}, [scrollRef]);
	const restoreReading = useCallback(() => {
		const scroll = scrollRef.current;
		const saved = reading.current;
		if (!scroll || !saved) return;
		const node = saved.node.isConnected ? saved.node : scroll.querySelectorAll<HTMLElement>(".lh-source-passage p, [data-question-part] p")[saved.index];
		if (node && node.textContent === saved.text) scroll.scrollTop += node.getBoundingClientRect().top - saved.top;
	}, [scrollRef]);
	const reveal = useCallback((target: HTMLElement) => {
		const scroll = scrollRef.current;
		if (!scroll) return;
		anchor.current = target;
		following.current = true;
		fitTail();
		scroll.scrollTop += target.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
		captureReading();
	}, [scrollRef, fitTail, captureReading]);

	useLayoutEffect(() => {
		if (!enabled) { reading.current = null; return; }
		if (!busy && !anchor.current) return; // saved history keeps its normal initial bottom position
		stopScroll();
		if (busy && !wasBusy.current) { anchor.current = null; responseId.current = null; reading.current = null; }
		wasBusy.current = busy;
		const scroll = scrollRef.current;
		if (!scroll) return;
		let revealedStart = false;
		if (busy && activePartId) {
			const passage = [...scroll.querySelectorAll<HTMLElement>("[data-stream-part-id]")].find(node => node.dataset.streamPartId === activePartId);
			const id = passage?.dataset.sourceMessageId ?? activePartId;
			if (passage && responseId.current !== id) {
				responseId.current = id;
				if (following.current) { reveal(passage); revealedStart = true; }
			}
		}
		fitTail();
		if (!revealedStart) restoreReading();
		captureReading();
	}, [enabled, busy, activePartId, contentRevision, fitTail, scrollRef, stopScroll, restoreReading, captureReading, reveal]);
	// Passive setup runs after the sibling ConversationContent attaches its
	// refs. A layout effect here can see null and never register the controller.
	useEffect(() => {
		const scroll = scrollRef.current;
		if (!enabled || !scroll) return;
		const observer = new ResizeObserver(() => {
			if (!anchor.current && !wasBusy.current) return;
			fitTail(); restoreReading(); captureReading();
		});
		observer.observe(scroll);
		if (contentRef.current) observer.observe(contentRef.current);
		const onScroll = () => {
			captureReading();
			following.current = anchor.current?.isConnected
				? anchor.current.getBoundingClientRect().top <= scroll.getBoundingClientRect().top + 1
				: scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop <= 70;
		};
		scroll.addEventListener("scroll", onScroll, { passive: true });
		const controller = { capture: () => { following.current = true; captureReading(); }, reveal, following: () => following.current };
		readingControllers.set(scroll, controller);
		return () => {
			observer.disconnect();
			scroll.removeEventListener("scroll", onScroll);
			if (readingControllers.get(scroll) === controller) readingControllers.delete(scroll);
			reading.current = null;
			scroll.style.removeProperty("--lh-reading-tail");
			anchor.current = null;
			responseId.current = null;
			wasBusy.current = false;
			following.current = true;
		};
	}, [enabled, fitTail, scrollRef, contentRef, restoreReading, captureReading, reveal]);
	return null;
}
