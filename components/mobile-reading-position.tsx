"use client";

import { useCallback, useLayoutEffect, useRef } from "react";
import { useStickToBottomContext } from "use-stick-to-bottom";

/** Mobile reading is anchored to the FIRST prose of a response, not its tail.
 * Streaming, question arrival and footer geometry must not chase unread text.
 * A temporary reading tail lets even the first short chunk reach the top;
 * it yields naturally as that explanation grows. No pacing/inference authority.
 */
export function MobileReadingPosition({ enabled, busy, activePartId }: { enabled: boolean; busy: boolean; activePartId?: string }) {
	const { scrollRef, stopScroll } = useStickToBottomContext();
	const wasBusy = useRef(false);
	const anchor = useRef<HTMLElement | null>(null);
	const fitTail = useCallback(() => {
		const scroll = scrollRef.current;
		const passage = anchor.current;
		const tail = scroll?.querySelector<HTMLElement>('[data-testid="dock-spacer"]');
		if (!scroll || !passage?.isConnected || !tail) return;
		const afterStart = tail.getBoundingClientRect().top - passage.getBoundingClientRect().top;
		const height = `${Math.max(0, Math.ceil(scroll.clientHeight - afterStart))}px`;
		if (scroll.style.getPropertyValue("--lh-reading-tail") !== height) scroll.style.setProperty("--lh-reading-tail", height);
	}, [scrollRef]);

	useLayoutEffect(() => {
		if (!enabled) return;
		stopScroll();
		if (busy && !wasBusy.current) anchor.current = null;
		wasBusy.current = busy;
		const scroll = scrollRef.current;
		if (!scroll) return;
		if (busy && !anchor.current && activePartId) {
			const passage = [...scroll.querySelectorAll<HTMLElement>("[data-stream-part-id]")].find(node => node.dataset.streamPartId === activePartId);
			if (passage) {
				anchor.current = passage;
				fitTail();
				scroll.scrollTop += passage.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
			}
		}
		fitTail();
	});
	useLayoutEffect(() => {
		const scroll = scrollRef.current;
		if (!enabled || !scroll) return;
		const observer = new ResizeObserver(fitTail);
		observer.observe(scroll);
		return () => {
			observer.disconnect();
			scroll.style.removeProperty("--lh-reading-tail");
			anchor.current = null;
			wasBusy.current = false;
		};
	}, [enabled, fitTail, scrollRef]);
	return null;
}
