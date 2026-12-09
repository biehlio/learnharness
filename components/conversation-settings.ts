"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatSettings, ModelsSettings } from "@/src/core";
import { useSettingsSaved } from "./settings-signal";

const SESSION_SETTINGS_SAVED = "lh:session-settings-saved";
export function notifySessionSettingsSaved(chatId: string, settings?: ChatSettings) {
	window.dispatchEvent(new CustomEvent(SESSION_SETTINGS_SAVED, { detail: { chatId, settings } }));
}

/** The conversation identity reader, independent of any visible selector.
 * An unresolved session is not a legacy session: only a successful read can
 * authorize falling back to Strong. Global defaults never overwrite its pins.
 */
export function useConversationSettings(chatId?: string) {
	const [models, setModels] = useState<ModelsSettings>();
	const pendingRead = useRef<AbortController | null>(null);
	const [record, setRecord] = useState<{ chatId: string; settings?: ChatSettings }>();
	const session = record?.chatId === chatId ? record : undefined;
	const setSession = useCallback((next: { settings?: ChatSettings }) => {
		if (chatId) setRecord({ chatId, ...next });
	}, [chatId]);
	const readRecord = useCallback(() => {
		pendingRead.current?.abort();
		const controller = new AbortController();
		pendingRead.current = controller;
		if (chatId) {
			fetch(`/api/chats/${chatId}`, { signal: controller.signal })
				.then(response => { if (!response.ok) throw new Error("Session settings unavailable"); return response.json() as Promise<{ settings?: ChatSettings }>; })
				.then(body => { if (!controller.signal.aborted) setSession(body); }).catch(() => {});
		}
		fetch("/api/settings", { signal: controller.signal })
			.then(response => { if (!response.ok) throw new Error("Model defaults unavailable"); return response.json() as Promise<{ settings: { models?: ModelsSettings } | null }>; })
			.then(body => { if (!controller.signal.aborted) setModels(body.settings?.models); }).catch(() => {});
		return () => controller.abort();
	}, [chatId, setSession]);
	useEffect(readRecord, [readRecord]);
	useEffect(() => () => pendingRead.current?.abort(), []);
	useSettingsSaved(section => { if (section === "models") readRecord(); });
	useEffect(() => {
		const saved = (event: Event) => {
			const detail = (event as CustomEvent<{ chatId: string; settings?: ChatSettings }>).detail;
			if (detail.chatId !== chatId) return;
			if (detail.settings) {
				pendingRead.current?.abort();
				setSession({ settings: detail.settings });
			} else readRecord();
		};
		window.addEventListener(SESSION_SETTINGS_SAVED, saved);
		return () => window.removeEventListener(SESSION_SETTINGS_SAVED, saved);
	}, [chatId, readRecord, setSession]);
	const strong = models?.strong;
	const override: ChatSettings | undefined = chatId ? session ? {
		model: session.settings?.model ?? strong?.model,
		thinkingLevel: session.settings?.thinkingLevel ?? strong?.thinkingLevel,
	} : undefined : strong;
	return { models, setModels, session, setSession, override };
}
