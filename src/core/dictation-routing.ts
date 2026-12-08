import { batchDictationLanguageHint, isDictationEngineId, isDictationLanguage, isDictationProvider, isElevenLabsDictationLanguage, isGroqDictationModel, type DictationEngineId, type GroqDictationModel, type DictationLanguage, type ElevenLabsDictationLanguage } from "./dictation.ts";
import { normalizeBaseUrl, type DictationSettings } from "./settings.ts";

/** Immutable, effective configuration: language is the selected engine's hint,
 * never another engine's saved preference. Secrets are not recording metadata. */
export interface DictationRunConfig {
	engine: DictationEngineId;
	language: DictationLanguage;
	elevenlabsLanguage: ElevenLabsDictationLanguage;
	groqModel: GroqDictationModel;
	customBaseUrl: string;
	customModel: string;
}
export interface DictationRouting {
	preferences: DictationSettings;
	configuration: DictationRunConfig | null;
	error: string | null;
}
const record = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
export const DICTATION_CHOICE_REQUIRED = "Choose a dictation engine in Settings → Providers → Dictation.";

/** Compatible reads, strict routing. Never discard a malformed explicit field
 * and then infer a different destination from credentials. */
export function resolveDictationRouting(raw: unknown, deepgramKeyPresent = false): DictationRouting {
	const invalid = (): DictationRouting => ({ preferences: record(raw) ? raw as DictationSettings : {}, configuration: null, error: "Dictation settings need repair. Choose an engine and valid language in Settings → Providers → Dictation." });
	if (raw !== undefined && !record(raw)) return invalid();
	const r = (raw ?? {}) as Record<string, unknown>;
	if ((r.engine !== undefined && r.engine !== null && !isDictationEngineId(r.engine)) || (r.provider !== undefined && !isDictationProvider(r.provider))) return invalid();
	if (r.provider !== undefined && r.engine !== undefined && r.provider !== r.engine) return { ...invalid(), error: "Conflicting dictation choices. Choose an engine in Settings → Providers → Dictation." };
	for (const field of ["language", "openaiLanguage", "groqLanguage", "customLanguage"]) if (r[field] !== undefined && !isDictationLanguage(r[field])) return invalid();
	if (r.elevenlabsLanguage !== undefined && !isElevenLabsDictationLanguage(r.elevenlabsLanguage)) return invalid();
	if (r.groqModel !== undefined && !isGroqDictationModel(r.groqModel)) return invalid();
	for (const field of ["customBaseUrl", "customModel"]) if (r[field] !== undefined && (typeof r[field] !== "string" || (r[field] as string).length > 2048)) return invalid();
	const explicit = r.engine !== undefined ? r.engine : r.provider;
	const engine = (explicit ?? (r.engine === null ? null : deepgramKeyPresent ? "deepgram" : null)) as DictationEngineId | null;
	const prefs: DictationSettings = { ...r, engine, language: (r.language ?? "en") as DictationLanguage, elevenlabsLanguage: (r.elevenlabsLanguage ?? "auto") as ElevenLabsDictationLanguage };
	for (const batch of ["openai", "groq", "custom"] as const) {
		const field = `${batch}Language` as const;
		prefs[field] = r[field] as DictationLanguage | undefined ?? (explicit === batch && r.language !== undefined ? batchDictationLanguageHint(r.language as DictationLanguage) ?? "multi" : "multi");
	}
	if (!engine) return { preferences: prefs, configuration: null, error: DICTATION_CHOICE_REQUIRED };
	return {
		preferences: prefs, error: null, configuration: {
			engine, language: engine === "deepgram" ? prefs.language! : engine === "openai" || engine === "groq" || engine === "custom" ? batchDictationLanguageHint(prefs[`${engine}Language`]!) ?? "multi" : "multi",
			elevenlabsLanguage: prefs.elevenlabsLanguage!, groqModel: (r.groqModel as GroqDictationModel | undefined) ?? "whisper-large-v3-turbo", customBaseUrl: (r.customBaseUrl as string | undefined) ?? "", customModel: (r.customModel as string | undefined) ?? "",
		}
	};
}

/** Repair is only an explicit engine-choice write, never a read migration.
 * Valid independent preferences and unknown future setup remain untouched. */
export function dictationEngineChoice(raw: DictationSettings, engine: DictationEngineId): DictationSettings {
	const next = { ...raw, engine };
	delete next.provider;
	if (!isDictationLanguage(next.language)) next.language = "en";
	if (!isElevenLabsDictationLanguage(next.elevenlabsLanguage)) next.elevenlabsLanguage = "auto";
	for (const batch of ["openai", "groq", "custom"] as const) {
		const field = `${batch}Language` as const;
		if (!isDictationLanguage(next[field])) next[field] = "multi";
	}
	if (next.groqModel !== undefined && !isGroqDictationModel(next.groqModel)) delete next.groqModel;
	if (next.customBaseUrl !== undefined) {
		if (typeof next.customBaseUrl !== "string" || next.customBaseUrl.length > 2048 || (next.customBaseUrl.trim() && !normalizeBaseUrl(next.customBaseUrl))) delete next.customBaseUrl;
		else next.customBaseUrl = normalizeBaseUrl(next.customBaseUrl);
	}
	if (next.customModel !== undefined) {
		if (typeof next.customModel !== "string" || next.customModel.length > 256) delete next.customModel;
		else next.customModel = next.customModel.trim();
	}
	return next;
}
