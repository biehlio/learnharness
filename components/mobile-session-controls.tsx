"use client";

import { useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { ArrowLeftIcon, XIcon } from "lucide-react";
import { HostDialog } from "./host-dialog";
import { useInteractionLayers } from "./interaction-layers";
import { PlanPopup, type PopupMessage } from "./plan-block";
import { CoverageRing } from "./extraction-coverage";

export type MobileControlsPage = "controls" | "plan" | "coverage";

/** One modal owns both the controls list and its detail pages. The answer host
 * remains mounted outside this dialog, suspended by MobileSessionContext. */
export function MobileSessionControls({ page, onPage, onClose, messages, hasPlan, chatId, coverageRefresh, practice, children }: {
	page: MobileControlsPage;
	onPage(page: MobileControlsPage): void;
	onClose(): void;
	messages: readonly PopupMessage[];
	hasPlan: boolean;
	chatId: string;
	coverageRefresh: number;
	practice: boolean;
	children: ReactNode;
}) {
	const titleId = useId();
	const heading = useRef<HTMLHeadingElement>(null);
	const interactions = useInteractionLayers();
	useLayoutEffect(() => { heading.current?.focus({ preventScroll: true }); }, [page]);
	function moveFocus(event: KeyboardEvent<HTMLElement>) {
		// Native Tab is suppressed globally; only this active sheet cycles its controls.
		if (event.key !== "Tab" || event.metaKey || event.ctrlKey || event.altKey || !interactions.isElementEligible(event.currentTarget)) return;
		const stops = [...event.currentTarget.querySelectorAll<HTMLElement>("button, input, a[href]")]
			.filter(element => (!element.hasAttribute("tabindex") || element.tabIndex >= 0) && !element.matches(":disabled") && interactions.isElementEligible(element));
		if (!stops.length) return;
		const index = stops.indexOf(document.activeElement as HTMLElement);
		const next = index < 0 ? (event.shiftKey ? stops.length - 1 : 0) : (index + (event.shiftKey ? -1 : 1) + stops.length) % stops.length;
		event.preventDefault(); event.stopPropagation();
		stops[next]?.focus();
	}
	return <HostDialog open onClose={() => { onClose(); return "closed"; }} aria-label="Session controls" headingRef={heading}
		backdropProps={{ className: "fixed inset-0 flex items-end bg-background/60 backdrop-blur-sm" }}
		frame={<section data-testid="mobile-session-controls" onKeyDown={moveFocus} className="flex h-[70dvh] w-full min-w-0 flex-col rounded-t-2xl border bg-card p-4 pb-[max(16px,env(safe-area-inset-bottom))] text-card-foreground shadow-xl" />}>
		<div className="mb-4 flex shrink-0 items-center gap-2">
			{page !== "controls" && <button type="button" aria-label="Back" onClick={() => onPage("controls")} className="flex min-h-11 items-center gap-1 rounded-lg px-2 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"><ArrowLeftIcon aria-hidden className="size-4" />Back</button>}
			<h2 id={titleId} ref={heading} tabIndex={-1} className="min-w-0 flex-1 text-base font-medium">{page === "controls" ? "Session controls" : page === "plan" ? "Plan" : "Extraction coverage"}</h2>
			<button type="button" aria-label="Close session controls" onClick={onClose} className="flex size-11 shrink-0 items-center justify-center rounded-lg hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"><XIcon aria-hidden className="size-4" /></button>
		</div>
		{page === "plan" && <PlanPopup messages={messages} onClose={onClose} embedded />}
		<div hidden={page === "plan"} className="min-h-0 overflow-y-auto overscroll-contain text-sm">
			<div hidden={page !== "controls"} className="flex flex-col gap-3">
				{hasPlan && <button type="button" onClick={() => onPage("plan")} className="min-h-11 rounded-lg border px-3 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">Plan</button>}
				{children}
			</div>
			{!practice && <CoverageRing chatId={chatId} refreshKey={coverageRefresh} sheet={{ detail: page === "coverage", onOpenDetail: () => onPage("coverage") }} />}
		</div>
	</HostDialog>;
}
