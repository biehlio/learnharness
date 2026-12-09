"use client";

import { useSyncExternalStore } from "react";

const phoneViewport = "(width < 768px)";

function browserPhoneQuery() {
	return typeof navigator !== "undefined" && !navigator.userAgent?.includes("Electron") && typeof window.matchMedia === "function"
		? window.matchMedia(phoneViewport) : null;
}

function subscribe(onChange: () => void) {
	const query = browserPhoneQuery();
	query?.addEventListener("change", onChange);
	return () => query?.removeEventListener("change", onChange);
}

export function useBrowserPhoneViewport() {
	return useSyncExternalStore(subscribe, () => browserPhoneQuery()?.matches ?? false, () => false);
}
