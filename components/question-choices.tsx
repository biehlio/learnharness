"use client";

import { Children, useEffect, useState, type ReactNode } from "react";
import useEmblaCarousel from "embla-carousel-react";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";

/** Presentation only: browsing never changes the form's answer or confidence.
 * Trailing controls stay directly available outside the carousel.
 */
export function QuestionChoices({ carousel, currentIndex, children, trailing, className, role }: {
	carousel: boolean;
	currentIndex: number;
	children: ReactNode;
	trailing?: ReactNode;
	className: string;
	role: "group" | "radiogroup";
}) {
	return carousel ? <><LoopingQuizChoices currentIndex={currentIndex}>{children}</LoopingQuizChoices><div className={className}>{trailing}</div></>
		: <div className={className} role={role}>{children}{trailing}</div>;
}

function LoopingQuizChoices({ currentIndex, children }: { currentIndex: number; children: ReactNode }) {
	const choices = Children.toArray(children);
	const [viewport, api] = useEmblaCarousel({ loop: true });
	const [position, setPosition] = useState(0);
	useEffect(() => {
		if (!api) return;
		const update = () => setPosition(api.selectedScrollSnap());
		update();
		api.on("select", update).on("reInit", update);
		return () => { api.off("select", update).off("reInit", update); };
	}, [api]);
	useEffect(() => { if (currentIndex >= 0) api?.scrollTo(currentIndex); }, [api, currentIndex]);
	return <div>
		<div ref={viewport} className="overflow-hidden" role="radiogroup" aria-label="Answer choices" onFocusCapture={event => {
			const button = (event.target as HTMLElement).closest<HTMLElement>("[data-kbdrow]");
			if (button) api?.scrollTo(Number(button.dataset.kbdrow));
		}}>
			<div className="flex [touch-action:pan-y_pinch-zoom]">{choices.map((choice, index) => <div key={index} className="min-w-0 flex-[0_0_100%] p-0.5 [&>button]:min-h-28 [&>button]:w-full [&>button]:items-start">{choice}</div>)}</div>
		</div>
		<div className="flex items-center justify-between font-mono text-xs text-muted-foreground [&>button]:grid [&>button]:size-11 [&>button]:place-items-center [&>button]:rounded-md [&>button:hover]:bg-accent [&>button:active]:translate-y-px">
			<button type="button" aria-label="Previous answer" onClick={() => api?.scrollPrev()}><ChevronLeftIcon className="size-4" /></button>
			<span aria-label="Answer position" aria-live="polite">{position + 1} / {choices.length}</span>
			<button type="button" aria-label="Next answer" onClick={() => api?.scrollNext()}><ChevronRightIcon className="size-4" /></button>
		</div>
	</div>;
}
