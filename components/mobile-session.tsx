"use client";

import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** The real mobile session shares its transcript scroll surface with questions.
 * Form state and submission authority stay with the mounted host form.
 */
export const MobileSessionContext = createContext<{
	questionHost: HTMLElement | null;
	controls?: ReactNode;
	questionControls?: (confidence: ReactNode) => ReactNode;
} | null>(null);
export const useMobileSession = () => useContext(MobileSessionContext);

export function MobileQuestionBody({ active, children }: { active: boolean | undefined; children: ReactNode }) {
	const mobile = useMobileSession();
	if (!mobile?.questionHost) return children;
	return active ? createPortal(children, mobile.questionHost) : null;
}
