export const DICTATION_ENGINES = [
	{ id: "deepgram", label: "Deepgram", keyId: "DEEPGRAM_API_KEY" },
	{ id: "elevenlabs", label: "ElevenLabs", keyId: "ELEVENLABS_API_KEY" },
	{ id: "parakeet", label: "Parakeet (on host)" },
	{ id: "custom", label: "Custom transcription server" },
	{ id: "openai", label: "OpenAI", keyId: "OPENAI_API_KEY" },
	{ id: "groq", label: "Groq", keyId: "GROQ_API_KEY" },
] as const;
export type DictationEngineId = (typeof DICTATION_ENGINES)[number]["id"];
export function isDictationEngineId(value: unknown): value is DictationEngineId {
	return DICTATION_ENGINES.some(engine => engine.id === value);
}
export const GROQ_DICTATION_MODELS = ["whisper-large-v3-turbo", "whisper-large-v3"] as const;
export type GroqDictationModel = (typeof GROQ_DICTATION_MODELS)[number];
export function isGroqDictationModel(value: unknown): value is GroqDictationModel {
	return GROQ_DICTATION_MODELS.some(model => model === value);
}
export const DICTATION_SAMPLE_RATE = 16000;
/** Batch engines buffer at most ten minutes of mono s16le audio. */
export const DICTATION_MAX_PCM_BYTES = 10 * 60 * DICTATION_SAMPLE_RATE * 2;

/** Nova-3 monolingual language codes, including documented locale aliases.
 * Source: https://developers.deepgram.com/docs/models-languages-overview
 * Multilingual is a separate mode; its supported language set differs.
 */
const NOVA_3_LANGUAGES = [
	["Afrikaans", ["af", "af-ZA"]],
	["Arabic", ["ar", "ar-AE", "ar-SA", "ar-QA", "ar-KW", "ar-SY", "ar-LB", "ar-PS", "ar-JO", "ar-EG", "ar-SD", "ar-TD", "ar-MA", "ar-DZ", "ar-TN", "ar-IQ", "ar-IR"]],
	["Armenian", ["hy"]],
	["Assamese", ["as", "as-IN"]],
	["Belarusian", ["be"]],
	["Bengali", ["bn"]],
	["Bosnian", ["bs"]],
	["Bulgarian", ["bg"]],
	["Catalan", ["ca"]],
	["Chinese (Cantonese, Traditional)", ["zh-HK"]],
	["Chinese (Mandarin, Simplified)", ["zh", "zh-CN", "zh-Hans"]],
	["Chinese (Mandarin, Traditional)", ["zh-TW", "zh-Hant"]],
	["Croatian", ["hr"]],
	["Czech", ["cs", "cs-CZ"]],
	["Danish", ["da", "da-DK"]],
	["Dutch", ["nl"]],
	["English", ["en", "en-US", "en-AU", "en-GB", "en-IN", "en-NZ"]],
	["Estonian", ["et"]],
	["Finnish", ["fi"]],
	["Flemish", ["nl-BE"]],
	["French", ["fr", "fr-CA"]],
	["Georgian", ["ka", "ka-GE"]],
	["German", ["de"]],
	["German (Switzerland)", ["de-CH"]],
	["Greek", ["el"]],
	["Gujarati", ["gu", "gu-IN"]],
	["Hebrew", ["he"]],
	["Hindi", ["hi"]],
	["Hungarian", ["hu"]],
	["Indonesian", ["id"]],
	["Italian", ["it"]],
	["Japanese", ["ja"]],
	["Kannada", ["kn"]],
	["Kazakh", ["kk", "kk-KZ"]],
	["Korean", ["ko", "ko-KR"]],
	["Latvian", ["lv"]],
	["Lithuanian", ["lt"]],
	["Macedonian", ["mk"]],
	["Malay", ["ms"]],
	["Marathi", ["mr"]],
	["Mongolian", ["mn"]],
	["Nepali", ["ne"]],
	["Norwegian", ["no"]],
	["Pashto", ["ps", "ps-AF"]],
	["Persian", ["fa"]],
	["Polish", ["pl"]],
	["Portuguese", ["pt", "pt-BR", "pt-PT"]],
	["Punjabi", ["pa", "pa-IN"]],
	["Romanian", ["ro"]],
	["Russian", ["ru"]],
	["Serbian", ["sr"]],
	["Slovak", ["sk"]],
	["Slovenian", ["sl"]],
	["Spanish", ["es", "es-419"]],
	["Swedish", ["sv", "sv-SE"]],
	["Tagalog", ["tl"]],
	["Tamil", ["ta"]],
	["Telugu", ["te"]],
	["Thai", ["th", "th-TH"]],
	["Turkish", ["tr", "tr-TR"]],
	["Ukrainian", ["uk"]],
	["Urdu", ["ur"]],
	["Vietnamese", ["vi"]],
] as const;

export type DictationLanguage = "multi" | (typeof NOVA_3_LANGUAGES)[number][1][number];

export const DICTATION_LANGUAGES: readonly { code: DictationLanguage; label: string }[] = [
	{ code: "multi", label: "Multilingual" },
	...NOVA_3_LANGUAGES.flatMap(([name, codes]) =>
		codes.map((code, i) => ({ code, label: i === 0 ? name : `${name} (${code})` })),
	).sort((a, b) => a.label.localeCompare(b.label, "en")),
];

export function isDictationLanguage(value: unknown): value is DictationLanguage {
	return DICTATION_LANGUAGES.some(({ code }) => code === value);
}

/** Only language varies. Keep the owner's tuned streaming parameters. */
export function deepgramListenUrl(language: DictationLanguage): string {
	return "wss://api.deepgram.com/v1/listen" +
		"?model=nova-3&encoding=linear16&sample_rate=16000&channels=1" +
		"&smart_format=true&punctuate=true&endpointing=300" +
		`&language=${encodeURIComponent(language)}`;
}

export const DICTATION_PROVIDERS = [
	{ id: "deepgram", label: "Deepgram", keyId: "DEEPGRAM_API_KEY" },
	{ id: "elevenlabs", label: "ElevenLabs", keyId: "ELEVENLABS_API_KEY" },
] as const;
export type DictationProvider = (typeof DICTATION_PROVIDERS)[number]["id"];
export function isDictationProvider(value: unknown): value is DictationProvider {
	return DICTATION_PROVIDERS.some(({ id }) => id === value);
}

/** Canonical Scribe v3 Live languages (ISO 639-3); no Deepgram locale aliases.
 * The model catalog links scribe_v3_live to this supported-language list:
 * https://elevenlabs.io/docs/overview/models#scribe-v3-live
 * https://elevenlabs.io/docs/overview/capabilities/speech-to-text#supported-languages
 * Realtime accepts ISO 639-1/3; Automatic omits language_code, while Multilingual
 * enables multilang_mode: https://elevenlabs.io/docs/eleven-api/guides/how-to/speech-to-text/realtime/language-options
 * The separate WER table is for Scribe v2, not an additional Live language list.
 */
const SCRIBE_V3_LIVE_LANGUAGES = [
	["Afrikaans", "afr"],
	["Amharic", "amh"],
	["Arabic", "ara"],
	["Armenian", "hye"],
	["Assamese", "asm"],
	["Asturian", "ast"],
	["Azerbaijani", "aze"],
	["Belarusian", "bel"],
	["Bengali", "ben"],
	["Bosnian", "bos"],
	["Bulgarian", "bul"],
	["Burmese", "mya"],
	["Cantonese", "yue"],
	["Catalan", "cat"],
	["Cebuano", "ceb"],
	["Chichewa", "nya"],
	["Croatian", "hrv"],
	["Czech", "ces"],
	["Danish", "dan"],
	["Dutch", "nld"],
	["English", "eng"],
	["Estonian", "est"],
	["Filipino", "fil"],
	["Finnish", "fin"],
	["French", "fra"],
	["Fulah", "ful"],
	["Galician", "glg"],
	["Ganda", "lug"],
	["Georgian", "kat"],
	["German", "deu"],
	["Greek", "ell"],
	["Gujarati", "guj"],
	["Hausa", "hau"],
	["Hebrew", "heb"],
	["Hindi", "hin"],
	["Hungarian", "hun"],
	["Icelandic", "isl"],
	["Igbo", "ibo"],
	["Indonesian", "ind"],
	["Irish", "gle"],
	["Italian", "ita"],
	["Japanese", "jpn"],
	["Javanese", "jav"],
	["Kabuverdianu", "kea"],
	["Kannada", "kan"],
	["Kazakh", "kaz"],
	["Khmer", "khm"],
	["Korean", "kor"],
	["Kurdish", "kur"],
	["Kyrgyz", "kir"],
	["Lao", "lao"],
	["Latvian", "lav"],
	["Lingala", "lin"],
	["Lithuanian", "lit"],
	["Luo", "luo"],
	["Luxembourgish", "ltz"],
	["Macedonian", "mkd"],
	["Malay", "msa"],
	["Malayalam", "mal"],
	["Maltese", "mlt"],
	["Mandarin Chinese", "zho"],
	["Māori", "mri"],
	["Marathi", "mar"],
	["Mongolian", "mon"],
	["Nepali", "nep"],
	["Northern Sotho", "nso"],
	["Norwegian", "nor"],
	["Occitan", "oci"],
	["Odia", "ori"],
	["Pashto", "pus"],
	["Persian", "fas"],
	["Polish", "pol"],
	["Portuguese", "por"],
	["Punjabi", "pan"],
	["Romanian", "ron"],
	["Russian", "rus"],
	["Serbian", "srp"],
	["Shona", "sna"],
	["Sindhi", "snd"],
	["Sinhala", "sin"],
	["Slovak", "slk"],
	["Slovenian", "slv"],
	["Somali", "som"],
	["Spanish", "spa"],
	["Swahili", "swa"],
	["Swedish", "swe"],
	["Tamil", "tam"],
	["Tajik", "tgk"],
	["Telugu", "tel"],
	["Thai", "tha"],
	["Turkish", "tur"],
	["Ukrainian", "ukr"],
	["Umbundu", "umb"],
	["Urdu", "urd"],
	["Uzbek", "uzb"],
	["Vietnamese", "vie"],
	["Welsh", "cym"],
	["Wolof", "wol"],
	["Xhosa", "xho"],
	["Zulu", "zul"],
] as const;

export type ElevenLabsDictationLanguage = "auto" | "multi" | (typeof SCRIBE_V3_LIVE_LANGUAGES)[number][1];

export const ELEVENLABS_DICTATION_LANGUAGES: readonly { code: ElevenLabsDictationLanguage; label: string }[] = [
	{ code: "auto", label: "Automatic" },
	{ code: "multi", label: "Multilingual" },
	...SCRIBE_V3_LIVE_LANGUAGES.map(([label, code]) => ({ code, label }))
		.sort((a, b) => a.label.localeCompare(b.label, "en")),
];

export function isElevenLabsDictationLanguage(value: unknown): value is ElevenLabsDictationLanguage {
	return ELEVENLABS_DICTATION_LANGUAGES.some(({ code }) => code === value);
}

/** Browser-safe guidance shared by the token route and its strict client allowlist. */
export function elevenLabsAuthenticationError(status: 401 | 403): string {
	return `ElevenLabs rejected authentication (${status}): check your ElevenLabs API key in Settings → Providers → Dictation and replace it if invalid or revoked.`;
}

/** Batch HTTP engines send a single ISO 639-1 hint, or omit the hint for
 * automatic detection. Regional language/script choices are Deepgram-only;
 * these are generic hints, not a guarantee of every model's capabilities.
 * https://developers.openai.com/api/reference/resources/audio/subresources/transcriptions/methods/create
 * https://console.groq.com/docs/api-reference
 *
 * Keep the persisted language vocabulary unchanged: choosing another engine
 * must not rewrite a saved Deepgram locale. The picker and HTTP request
 * instead use the same projection into the effective hint. */
export function batchDictationLanguageHint(language: DictationLanguage): DictationLanguage | undefined {
	if (language === "multi") return undefined;
	// Every saved locale alias has its base language in the shared catalog.
	return language.split("-")[0] as DictationLanguage;
}

export const BATCH_DICTATION_LANGUAGES: typeof DICTATION_LANGUAGES = [
	{ code: "multi", label: "Automatic (detect language)" },
	...DICTATION_LANGUAGES.filter(({ code }) => code !== "multi" && code === batchDictationLanguageHint(code))
		.map((item) => item.code === "zh" ? { ...item, label: "Chinese" } : item)
		.sort((a, b) => a.label.localeCompare(b.label, "en")),
];
