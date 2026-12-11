"use client";

import { createContext, useContext, useRef, type ReactNode } from "react";

/** Form state and submission authority stay with the mounted host form.
 * The transcript host remains available for unrevealed reading positioning.
 */
export const MobileSessionContext = createContext<{
	questionHost: HTMLElement | null;
	controlsOpen?: boolean;
	controls?: ReactNode;
	questionControls?: (confidence: ReactNode) => ReactNode;
} | null>(null);
export const useMobileSession = () => useContext(MobileSessionContext);

/** The same approved dismissal gesture is used by native and structured inputs. */
export function MobileAnswerGrip({ onHide }: { onHide(): void }) {
	const start = useRef<number | null>(null);
	return <button type="button" aria-label="Hide answer card"
		className="flex h-8 w-full shrink-0 touch-none items-center justify-center rounded-t-2xl focus-visible:ring-2 focus-visible:ring-ring"
		onClick={event => { if (event.detail === 0) onHide(); }}
		onPointerDown={event => { start.current = event.clientY; event.currentTarget.setPointerCapture(event.pointerId); }}
		onPointerUp={event => { const from = start.current; start.current = null; if (from !== null && event.clientY - from >= 72) onHide(); }}
		onPointerCancel={() => { start.current = null; }}>
		<span aria-hidden className="h-1 w-10 rounded-full bg-muted-foreground/40" />
	</button>;
}
