"use client";

import { useSyncExternalStore } from "react";
import { DICTATION_CHOICE_REQUIRED, normalizeBaseUrl, type GroqDictationModel, resolveDictationRouting, type DictationRunConfig, type DictationRouting, type DictationEngineId, type ElevenLabsDictationLanguage, type DictationLanguage, type DictationSettings, type UserSettings } from "@/src/core";
import { notifySettingsSaved, onSettingsSaved } from "@/components/settings-signal";
export type { DictationRunConfig } from "@/src/core";

interface DictationPreferenceSnapshot {
	engine: DictationEngineId | null | undefined;
	language: DictationLanguage | undefined;
	elevenlabsLanguage: ElevenLabsDictationLanguage;
	preferences: DictationSettings;
	saving: boolean;
	error: string | null;
}
const INITIAL: DictationPreferenceSnapshot = {
	engine: undefined,
	language: undefined,
	elevenlabsLanguage: "auto",
	preferences: {},
	saving: false,
	error: null,
};

export function createDictationLanguageStore(request: typeof fetch, saved: () => void = () => { }) {
	let snapshot = INITIAL;
	let routing: DictationRouting | undefined;
	let reading: Promise<DictationLanguage> | null = null;
	let writing: Promise<boolean> | null = null;
	let revision = 0;
	let needsRead = true;
	let failedWrite = false;
	const listeners = new Set<() => void>();
	const publish = (patch: Partial<DictationPreferenceSnapshot>) => {
		snapshot = { ...snapshot, ...patch };
		for (const listener of listeners) listener();
	};
	function accept(next: DictationRouting) {
		routing = next;
		const prefs = next.preferences;
		publish({
			engine: next.configuration?.engine ?? null,
			language: prefs.language ?? "en",
			elevenlabsLanguage: prefs.elevenlabsLanguage ?? "auto",
			preferences: prefs,
			error: failedWrite ? "Could not save dictation preference. Try again." : next.error,
		});
	}
	function load(refresh = false): Promise<DictationLanguage> {
		if (writing) return getLanguage();
		if (reading && !refresh) return reading;
		if (!refresh && !needsRead && snapshot.language !== undefined) return Promise.resolve(snapshot.language);
		const version = ++revision;
		needsRead = true;
		reading = Promise.resolve().then(async () => {
			try {
				const res = await request("/api/settings", { cache: "no-store" });
				if (!res.ok) throw new Error();
				const body = await res.json() as { settings: UserSettings | null; dictationRouting?: DictationRouting; };
				if (!("settings" in body) || (body.settings !== null && (typeof body.settings !== "object" || Array.isArray(body.settings)))) throw new Error();
				if (version !== revision) return getLanguage();
				const reported = body.dictationRouting;
				let confirmed = resolveDictationRouting(body.settings?.dictation);
				if (reported) {
					confirmed = resolveDictationRouting(reported.preferences);
					if (reported.configuration) {
						if (!confirmed.configuration || Object.entries(confirmed.configuration).some(([key, value]) => reported.configuration![key as keyof DictationRunConfig] !== value)) throw new Error();
					} else {
						confirmed = { ...confirmed, configuration: null, error: confirmed.error ?? "Dictation settings could not be confirmed. Choose an engine in Settings." };
					}
				}
				accept(confirmed);
				needsRead = false;
				return snapshot.language!;
			} catch {
				if (version !== revision) return getLanguage();
				const message = "Could not load dictation settings. Try again.";
				publish({ error: message });
				throw new Error(message);
			} finally { if (version === revision) reading = null; }
		});
		return reading;
	}
	function savePreference(patch: DictationSettings): Promise<boolean> {
		if (writing || snapshot.language === undefined) return Promise.resolve(false);
		revision++; reading = null;
		writing = Promise.resolve().then(async () => {
			try {
				const res = await request("/api/settings/dictation", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
				if (!res.ok) throw new Error();
				const body = await res.json() as { settings?: UserSettings; dictationRouting?: DictationRouting; };
				const confirmed = body.settings?.dictation;
				if (!confirmed || Object.entries(patch).some(([key, value]) => JSON.stringify(confirmed[key as keyof DictationSettings]) !== JSON.stringify(value))) throw new Error();
				const reported = body.dictationRouting;
				if (!reported?.configuration || reported.error !== null) throw new Error();
				const next = resolveDictationRouting(reported.preferences);
				if (!next.configuration || Object.entries(next.configuration).some(([key, value]) => reported.configuration![key as keyof DictationRunConfig] !== value)) throw new Error();
				const echoed = resolveDictationRouting(confirmed);
				if (echoed.error && echoed.error !== DICTATION_CHOICE_REQUIRED) throw new Error();
				// Only the server can confirm legacy keyed Deepgram. Its effective
				// selection need not be materialized by a language-only write.
				if (confirmed.engine === undefined && confirmed.provider === undefined && next.configuration.engine === "deepgram") echoed.preferences.engine = "deepgram";
				const fields = new Set([...Object.keys(echoed.preferences), ...Object.keys(next.preferences)]);
				if ([...fields].some(key => JSON.stringify(echoed.preferences[key as keyof DictationSettings]) !== JSON.stringify(next.preferences[key as keyof DictationSettings]))) throw new Error();
				needsRead = false;
				failedWrite = false;
				accept(next);
				saved();
				return true;
			} catch { failedWrite = true; publish({ error: "Could not save dictation preference. Try again." }); return false; }
			finally { writing = null; publish({ saving: false }); }
		});
		publish({ saving: true, error: null });
		return writing;
	}
	async function getLanguage(): Promise<DictationLanguage> {
		for (;;) {
			if (writing) await writing;
			else if (reading) await reading;
			else if (needsRead || snapshot.language === undefined) await load();
			else return snapshot.language;
		}
	}
	async function getConfiguration(): Promise<DictationRunConfig> {
		if (reading) await reading;
		if (writing && !await writing) throw new Error("Could not save dictation preference. Try again.");
		if (failedWrite) throw new Error("Could not save dictation preference. Try again.");
		await load(true);
		// A subscriber can begin a write while fresh routing publishes.
		if (writing) return getConfiguration();
		if (failedWrite || !routing?.configuration) throw new Error(snapshot.error ?? "Dictation settings unavailable");
		const config = { ...routing.configuration };
		if (!["deepgram", "elevenlabs", "openai", "groq", "custom", "parakeet"].includes(config.engine)) throw new Error(`${config.engine} dictation is not available yet. Configure another engine explicitly in Settings.`);
		if (config.engine === "custom" && (!config.customBaseUrl || normalizeBaseUrl(config.customBaseUrl) !== config.customBaseUrl || !config.customModel.trim())) throw new Error("Configure a transcription server URL and model in Settings.");
		if (config.engine === "openai" || config.engine === "groq") {
			const version = revision;
			const res = await request("/api/keys", { cache: "no-store" });
			const body = await res.json() as { keys?: { id: string; present: boolean; }[]; };
			if (!res.ok || !Array.isArray(body.keys)) throw new Error("Could not check dictation credentials");
			if (revision !== version || writing) return getConfiguration();
			const keyId = config.engine === "groq" ? "GROQ_API_KEY" : "OPENAI_API_KEY";
			if (!body.keys.some(key => key.id === keyId && key.present === true)) throw new Error(`Dictation needs ${config.engine === "groq" ? "a Groq" : "an OpenAI"} key`);
		}
		if (config.engine === "parakeet") {
			const res = await request("/api/stt/local", { cache: "no-store" });
			const body = await res.json() as { model?: { state?: string } };
			if (!res.ok || !body.model) throw new Error("Could not check the Parakeet speech model in Settings");
			if (body.model.state !== "ready") throw new Error("Download the Parakeet speech model in Settings → Providers → Dictation before recording");
		}
		return Object.freeze(config);
	}
	return {
		load,
		save: (language: DictationLanguage) => savePreference({ language }),
		saveGroqModel: (groqModel: GroqDictationModel) => savePreference({ groqModel }),
		saveCustomEndpoint: (customBaseUrl: string, customModel: string) => savePreference({ customBaseUrl, customModel }),
		saveEngine: (engine: DictationEngineId) => savePreference({ engine }),
		saveBatchLanguage: (engine: "openai" | "groq" | "custom", language: DictationLanguage) => savePreference({ [`${engine}Language`]: language }),
		saveElevenLabsLanguage: (elevenlabsLanguage: ElevenLabsDictationLanguage) => savePreference({ elevenlabsLanguage }),
		getLanguage,
		getConfiguration,
		getSnapshot: () => snapshot,
		getServerSnapshot: () => INITIAL,
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => { listeners.delete(listener); };
		},
	};
}

let announcingSave = false;
const store = createDictationLanguageStore((...args) => fetch(...args), () => {
	// All our readers already received the confirmed PUT response. Keep the
	// repo's notification contract without depending on a redundant GET.
	announcingSave = true;
	try { notifySettingsSaved("dictation"); } finally { announcingSave = false; }
});
let readers = 0;
let stopSignals: (() => void) | undefined;

function subscribe(listener: () => void) {
	const off = store.subscribe(listener);
	if (readers++ === 0) {
		stopSignals = onSettingsSaved((section) => {
			if (section === "dictation" && !announcingSave) void store.load(true).catch(() => { });
		});
		// A confirmed preference lives for the window, not the page. Navigation
		// and reopening Settings must not add a new network failure point.
		void store.getLanguage().catch(() => { });
	}
	return () => { off(); if (--readers === 0) { stopSignals?.(); stopSignals = undefined; } };
}

export function useDictationLanguage() {
	const snapshot = useSyncExternalStore(subscribe, store.getSnapshot, store.getServerSnapshot);
	return { ...snapshot, load: store.load, save: store.save, saveEngine: store.saveEngine, saveBatchLanguage: store.saveBatchLanguage, saveGroqModel: store.saveGroqModel, saveCustomEndpoint: store.saveCustomEndpoint, saveElevenLabsLanguage: store.saveElevenLabsLanguage, getLanguage: store.getLanguage, getConfiguration: store.getConfiguration };
}
