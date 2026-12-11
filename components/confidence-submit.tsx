"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useMobileSession } from "./mobile-session";
import { ArrowUpIcon } from "lucide-react";
import { CONFIDENCE_STOPS } from "@/src/core";
import { CONFIDENCE_COLORS } from "./confidence-rail";
import { Button } from "./ui/button";
import { useInteractionLayers } from "./interaction-layers";
import { usePopoverDismiss } from "./popover-dismiss";
import { INTERACTION_LAYER_Z_BASE } from "./host-dialog";

const SIZE = 152;
const PAD = 12;
const CX = 112;
const CY = 104;
const RADIUS = 84;
// Concentric with the slider, with 12px beyond its 10px thumb. Continue
// inward around the anchor instead of leaving a rectangular upper-left corner.
const BACKGROUND_PATH = "M 124 10 A 106 106 0 0 0 18 116 L 18 140 Q 18 152 30 152 L 140 152 Q 152 152 152 140 L 152 22 Q 152 10 140 10 Z";

/** Confidence runs from the leftmost point to the top of a quarter circle. */
export function confidenceCurvePoint(value: number) {
	const angle = Math.PI + value / 100 * Math.PI / 2;
	return { x: CX + RADIUS * Math.cos(angle), y: CY + RADIUS * Math.sin(angle) };
}

export function confidenceCurveIndex(x: number, y: number): number {
	const probability = Math.max(0, Math.min(100, Math.atan2(CY - y, CX - x) / (Math.PI / 2) * 100));
	return CONFIDENCE_STOPS.reduce((nearest, stop, index) =>
		Math.abs(stop - probability) < Math.abs(CONFIDENCE_STOPS[nearest]! - probability) ? index : nearest, 0);
}

export function confidencePopupPlacement(button: { left: number; top: number; width: number; height: number }, viewport: { left: number; top: number; width: number; height: number }) {
	const edge = 8;
	const left = Math.max(viewport.left + edge, Math.min(button.left + button.width / 2 - CX - PAD, viewport.left + viewport.width - SIZE - edge));
	const top = Math.max(viewport.top + edge, Math.min(button.top + button.height / 2 - CY - PAD, viewport.top + viewport.height - SIZE - edge));
	return { left, top, buttonLeft: button.left - left, buttonTop: button.top - top };
}

interface ConfidenceSubmitProps {
	open: boolean;
	index: number;
	disabled: boolean;
	submitDisabled: boolean;
	onChange(index: number): void;
	onOpen(): void;
	dontKnow: boolean;
	onClose(): void;
	popupRef: RefObject<HTMLDivElement | null>;
}

/** The independent confidence popup escapes dock clipping; Submit stays in the form. */
export function MobileConfidenceSubmit(props: ConfidenceSubmitProps) {
	const anchorRef = useRef<HTMLButtonElement>(null);
	const id = useId();
	const controlsOpen = useMobileSession()?.controlsOpen ?? false;
	useEffect(() => { if (controlsOpen && props.open) props.onClose(); }, [controlsOpen, props.open, props.onClose]);
	return <div className="ml-auto flex shrink-0 items-center gap-2">
		<Button ref={anchorRef} type="button" variant="outline" data-confidence-trigger=""
			aria-label={props.dontKnow ? "Answer confidence unavailable" : `Answer confidence: ${CONFIDENCE_STOPS[props.index]}%`}
			aria-haspopup="dialog" aria-expanded={props.open} aria-controls={props.open ? id : undefined}
			disabled={props.dontKnow || props.disabled} className="h-11 min-w-11 rounded-lg px-2"
			onKeyDown={event => { if (event.key === "Enter" || event.key === " ") event.stopPropagation(); }}
			onClick={props.onOpen}>
			{props.dontKnow ? "—" : `${CONFIDENCE_STOPS[props.index]}%`}
		</Button>
		<Button type="submit" aria-label="Submit answer" disabled={props.submitDisabled} className="size-11 rounded-lg p-0">
			<ArrowUpIcon aria-hidden className="size-4" />
		</Button>
		{props.open && !controlsOpen && <ConfidencePopup {...props} anchorRef={anchorRef} id={id} />}
	</div>;
}

function ConfidencePopup({ anchorRef, id, index, disabled, onChange, onClose, popupRef }: ConfidenceSubmitProps & {
	anchorRef: RefObject<HTMLButtonElement | null>; id: string;
}) {
	const controller = useInteractionLayers();
	const sliderRef = useRef<SVGSVGElement>(null);
	const surfaceRef = useRef<HTMLDivElement>(null);
	const [placement, setPlacement] = useState<ReturnType<typeof confidencePopupPlacement> | null>(null);
	const focused = useRef(false);
	const close = useCallback((reason: string) => {
		onClose();
		if (reason === "escape" || reason === "adjustment") requestAnimationFrame(() => {
			if (controller.isElementEligible(anchorRef.current)) anchorRef.current?.focus({ preventScroll: true });
		});
	}, [onClose, anchorRef, controller]);
	const layer = usePopoverDismiss(anchorRef, true, close, { layerRootRef: popupRef, insideRef: popupRef });
	const portal = controller.getPortalContainer(anchorRef.current);
	useLayoutEffect(() => {
		const button = anchorRef.current;
		if (!button) return;
		const place = () => {
			const viewport = window.visualViewport;
			setPlacement(confidencePopupPlacement(button.getBoundingClientRect(), {
				left: viewport?.offsetLeft ?? 0, top: viewport?.offsetTop ?? 0,
				width: viewport?.width ?? window.innerWidth, height: viewport?.height ?? window.innerHeight,
			}));
		};
		place();
		const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
		observer?.observe(button);
		if (button.parentElement) observer?.observe(button.parentElement);
		window.addEventListener("scroll", place, true);
		window.addEventListener("resize", place);
		window.visualViewport?.addEventListener("resize", place);
		window.visualViewport?.addEventListener("scroll", place);
		return () => {
			observer?.disconnect();
			window.removeEventListener("scroll", place, true);
			window.removeEventListener("resize", place);
			window.visualViewport?.removeEventListener("resize", place);
			window.visualViewport?.removeEventListener("scroll", place);
		};
	}, [anchorRef]);
	useEffect(() => {
		if (!placement || !layer.isTop || focused.current) return;
		focused.current = true;
		sliderRef.current?.focus({ preventScroll: true });
		const surface = surfaceRef.current;
		if (!surface || !surface.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		surface.animate([{ transform: "scale(0.15)", opacity: 0 }, { transform: "scale(1)", opacity: 1 }], { duration: 250, easing: "ease-out" });
	}, [placement, layer.isTop]);

	const move = (event: PointerEvent<SVGSVGElement>) => {
		if (disabled) return;
		const rect = event.currentTarget.getBoundingClientRect();
		onChange(confidenceCurveIndex((event.clientX - rect.left) * 128 / rect.width, (event.clientY - rect.top) * 128 / rect.height));
	};
	const value = CONFIDENCE_STOPS[index]!;
	const color = CONFIDENCE_COLORS[index]!;
	const thumb = confidenceCurvePoint(value);
	if (!portal) return null;
	return createPortal(<div ref={popupRef} id={id} role="dialog" aria-label="Answer confidence" data-testid="confidence-popup"
		className="pointer-events-none fixed drop-shadow-lg" style={{ width: SIZE, height: SIZE, left: placement?.left ?? 0, top: placement?.top ?? 0,
			visibility: placement ? undefined : "hidden", zIndex: INTERACTION_LAYER_Z_BASE + layer.order }}
		onClick={event => event.stopPropagation()}
		onKeyDown={event => {
			if (!controller.isElementEligible(popupRef.current)) return;
			if (event.key === "Enter" && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey && !event.nativeEvent.isComposing) {
				event.preventDefault();
				event.stopPropagation();
				if (!event.repeat && !disabled) close("adjustment");
			}
		}}>
		<div ref={surfaceRef} data-testid="confidence-popup-surface" className="pointer-events-auto absolute inset-0 bg-card p-3"
			style={{ clipPath: `path("${BACKGROUND_PATH}")`, transformOrigin: placement ? `${placement.buttonLeft + 22}px ${placement.buttonTop + 22}px` : "bottom right" }}>
			<svg aria-hidden="true" viewBox="0 0 152 152" className="pointer-events-none absolute inset-0 size-full">
				<path d={BACKGROUND_PATH} fill="none" stroke="var(--border)" strokeWidth={2} />
			</svg>
			<svg ref={sliderRef} viewBox="0 0 128 128" width={128} height={128} role="slider" tabIndex={0}
				aria-label="Confidence" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-valuetext={`${value}%`}
				aria-disabled={disabled} className="overflow-visible rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring" style={{ touchAction: "none" }}
				onPointerDown={event => {
					if (disabled || !(event.target instanceof Element) || !event.target.closest("[data-confidence-hit]")) return;
					event.preventDefault();
					event.currentTarget.focus({ preventScroll: true });
					event.currentTarget.setPointerCapture(event.pointerId);
					move(event);
				}}
				onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) move(event); }}
				onPointerUp={event => {
					if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
					move(event);
					event.currentTarget.releasePointerCapture(event.pointerId);
					close("adjustment");
				}}
				onKeyDown={event => {
					if (!controller.isElementEligible(popupRef.current)) return;
					const delta = ["ArrowUp", "ArrowRight"].includes(event.key) ? 1 : ["ArrowDown", "ArrowLeft"].includes(event.key) ? -1 : 0;
					if (!delta && event.key !== "Home" && event.key !== "End") return;
					event.preventDefault(); event.stopPropagation();
					if (!disabled) onChange(event.key === "Home" ? 0 : event.key === "End" ? CONFIDENCE_STOPS.length - 1 : Math.max(0, Math.min(CONFIDENCE_STOPS.length - 1, index + delta)));
				}}>
				<path data-confidence-hit="" d="M 28 104 A 84 84 0 0 1 112 20" fill="none" stroke="transparent" strokeWidth={44} strokeLinecap="round" className="cursor-pointer" />
				<path data-testid="confidence-curve-track" d="M 28 104 A 84 84 0 0 1 112 20" fill="none" stroke={color} strokeWidth={4} strokeLinecap="round" pointerEvents="none" />
				<circle data-confidence-hit="" data-testid="confidence-curve-thumb" cx={thumb.x} cy={thumb.y} r={10} fill={color} stroke="var(--card)" strokeWidth={3} className="cursor-pointer" />
				<text x={28} y={124} textAnchor="middle" className="fill-muted-foreground text-[10px]">0%</text>
				<text x={112} y={8} textAnchor="middle" className="fill-muted-foreground text-[10px]">100%</text>
				<text x={64} y={110} textAnchor="middle" fill={color} className="font-mono text-xs">{value}%</text>
			</svg>
		</div>
	</div>, portal);
}
