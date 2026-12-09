"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatSettings, ModelsSettings } from "@/src/core";
import { useSettingsSaved } from "./settings-signal";

const SESSION_SETTINGS_SAVED = "lh:session-settings-saved";
const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

/** Decode the acknowledged session settings; a request is never a fallback. */
export function confirmedSessionSettings(body: unknown): ChatSettings | null {
	if (!body || typeof body !== "object" || Array.isArray(body) || !("settings" in body)) return null;
	const raw = body.settings;
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const settings: ChatSettings = {};
	if ("model" in raw && raw.model !== undefined) {
		const model = raw.model;
		if (!model || typeof model !== "object" || Array.isArray(model) || !("provider" in model) || !("id" in model)
			|| typeof model.provider !== "string" || !model.provider.trim() || typeof model.id !== "string" || !model.id.trim()) return null;
		settings.model = { provider: model.provider, id: model.id };
	}
	if ("thinkingLevel" in raw && raw.thinkingLevel !== undefined) {
		const level = THINKING_LEVELS.find(level => level === raw.thinkingLevel);
		if (level === undefined) return null;
		settings.thinkingLevel = level;
	}
	return settings;
}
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
