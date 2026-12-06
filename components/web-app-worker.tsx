"use client";

import { useEffect } from "react";

export function WebAppWorker() {
	useEffect(() => {
		if (!window.isSecureContext || navigator.userAgent.includes("Electron") || !navigator.serviceWorker) return;
		void navigator.serviceWorker.register("/learnharness-sw.js", { updateViaCache: "none" }).catch((error: unknown) => {
			console.warn("[web app] Could not register the offline launch screen:", error);
		});
	}, []);
	return null;
}
