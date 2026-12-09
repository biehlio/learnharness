"use client";

import { useCallback, useLayoutEffect, useRef } from "react";
import { useStickToBottomContext } from "use-stick-to-bottom";
import type { LhViewMessage } from "@/src/core";

const readingControllers = new WeakMap<HTMLElement, () => void>();

/** Move AND acknowledge the new anchor in the same turn. Queued chunks must
 * not restore the paragraph the learner deliberately jumped away from. */
export function jumpToLatestReadingPosition(scroll: HTMLElement) {
	scroll.scrollTo({ top: scroll.scrollHeight, behavior: "instant" });
	readingControllers.get(scroll)?.();
}

/** Mobile reading is anchored to the FIRST prose of a response, not its tail.
 * Streaming, question arrival and footer geometry must not chase unread text.
 * A temporary reading tail lets even the first short chunk reach the top;
 * it yields naturally as that explanation grows. No pacing/inference authority.
 */
export function MobileReadingPosition({ enabled, busy, activePartId, transcript }: { enabled: boolean; busy: boolean; activePartId?: string; transcript: readonly LhViewMessage[] }) {
	const { scrollRef, contentRef, stopScroll } = useStickToBottomContext();
	const wasBusy = useRef(false);
	const anchor = useRef<HTMLElement | null>(null);
	const reading = useRef<{ node: HTMLElement; index: number; text: string | null; top: number } | null>(null);
	// The view can allocate an equivalent message array on a geometry render.
	// Only content/identity/state changes retire automatic following.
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
		const paragraphs = [...scroll.querySelectorAll<HTMLElement>(".lh-source-passage p")];
		const viewport = scroll.getBoundingClientRect();
		const index = paragraphs.findIndex(node => { const box = node.getBoundingClientRect(); return box.bottom > viewport.top && box.top < viewport.bottom; });
		const node = paragraphs[index];
		reading.current = node ? { node, index, text: node.textContent, top: node.getBoundingClientRect().top } : null;
	}, [scrollRef]);
	const restoreReading = useCallback(() => {
		const scroll = scrollRef.current;
		const saved = reading.current;
		if (!scroll || !saved) return;
		const node = saved.node.isConnected ? saved.node : scroll.querySelectorAll<HTMLElement>(".lh-source-passage p")[saved.index];
		if (node && node.textContent === saved.text) scroll.scrollTop += node.getBoundingClientRect().top - saved.top;
	}, [scrollRef]);

	useLayoutEffect(() => {
		if (!enabled) { reading.current = null; return; }
		// Transcript/lifecycle changes stop automatic following. A scroll-context
		// render alone must NOT cancel an explicit jump requested by the learner.
		stopScroll();
		if (busy && !wasBusy.current) { anchor.current = null; reading.current = null; }
		wasBusy.current = busy;
		const scroll = scrollRef.current;
		if (!scroll) return;
		let revealedStart = false;
		if (busy && !anchor.current && activePartId) {
			const passage = [...scroll.querySelectorAll<HTMLElement>("[data-stream-part-id]")].find(node => node.dataset.streamPartId === activePartId);
			if (passage) {
				anchor.current = passage;
				revealedStart = true;
				fitTail();
				scroll.scrollTop += passage.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
			}
		}
		fitTail();
		// Canonical adoption/phase dividers can reflow prose above the viewport.
		// Preserve the actual paragraph being read, not an off-screen block edge.
		if (!revealedStart) restoreReading();
		captureReading();
	}, [enabled, busy, activePartId, contentRevision, fitTail, scrollRef, stopScroll, restoreReading, captureReading]);
	useLayoutEffect(() => {
		const scroll = scrollRef.current;
		if (!enabled || !scroll) return;
		const observer = new ResizeObserver(() => { fitTail(); restoreReading(); captureReading(); });
		observer.observe(scroll);
		if (contentRef.current) observer.observe(contentRef.current);
		scroll.addEventListener("scroll", captureReading, { passive: true });
		readingControllers.set(scroll, captureReading);
		return () => {
			observer.disconnect();
			scroll.removeEventListener("scroll", captureReading);
			if (readingControllers.get(scroll) === captureReading) readingControllers.delete(scroll);
			reading.current = null;
			scroll.style.removeProperty("--lh-reading-tail");
			anchor.current = null;
			wasBusy.current = false;
		};
	}, [enabled, fitTail, scrollRef, contentRef, restoreReading, captureReading]);
	return null;
}
