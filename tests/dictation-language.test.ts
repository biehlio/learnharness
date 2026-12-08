import { resolveDictationRouting } from "../src/core/dictation-routing.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { DICTATION_LANGUAGES, deepgramListenUrl, isDictationLanguage } from "../src/core/dictation.ts";
import { sanitizeUserSettings } from "../src/core/settings.ts";
import { resolveSettings } from "../src/core/settings-resolution.ts";
import { parseDictationSettingsBody } from "../src/server/settings-body.ts";

describe("Nova-3 dictation language contract", () => {
	it("offers monolingual languages/locales and a distinct multilingual mode", () => {
		assert.equal(DICTATION_LANGUAGES[0]?.code, "multi");
		assert.equal(new Set(DICTATION_LANGUAGES.map((item) => item.code)).size, DICTATION_LANGUAGES.length);
		for (const code of ["en", "fr", "ru", "sv", "pl", "en-GB", "pt-BR", "zh-Hant", "ar-EG", "multi"]) {
			assert.ok(isDictationLanguage(code), code);
		}
		// Xhosa and Zulu are documented for multi, not monolingual Nova-3.
		for (const code of ["xh", "zu", "en-CA", "auto", "xx", "pl&model=other", null, 3]) {
			assert.equal(isDictationLanguage(code), false, String(code));
		}
		const labels = DICTATION_LANGUAGES.slice(1).map((item) => item.label);
		assert.deepEqual(labels, [...labels].sort((a, b) => a.localeCompare(b, "en")));
	});

	it("only language varies in the streaming URL; all tuned parameters survive", () => {
		for (const { code: language } of DICTATION_LANGUAGES) {
			const url = new URL(deepgramListenUrl(language));
			assert.equal(url.origin + url.pathname, "wss://api.deepgram.com/v1/listen");
			assert.deepEqual(Object.fromEntries(url.searchParams), {
				model: "nova-3", encoding: "linear16", sample_rate: "16000", channels: "1",
				smart_format: "true", punctuate: "true", endpointing: "300", language,
			});
		}
	});

	it("old records default to English and explicit preferences resolve without a migration", () => {
		assert.equal(resolveSettings(null).dictation.language, "en");
		assert.equal(resolveSettings({ version: 1 }).dictation.language, "en");
		for (const language of ["pl", "multi", "en-GB"] as const) {
			const record = sanitizeUserSettings({ version: 1, dictation: { language } });
			assert.equal(record?.version, 1);
			assert.equal(resolveSettings(record).dictation.language, language);
		}
	});

	it("rejects invalid API values and preserves malformed raw routing for fail-closed confirmation", () => {
		assert.deepEqual(parseDictationSettingsBody({}), { ok: true, settings: {} });
		assert.deepEqual(parseDictationSettingsBody({ language: "multi" }), { ok: true, settings: { language: "multi" } });
		for (const value of [null, [], "pl", { language: "xx" }, { language: null }, { language: 3 }]) {
			assert.equal(parseDictationSettingsBody(value).ok, false);
		}
		for (const dictation of [null, [], "pl", { language: "xx" }, { language: 3 }]) {
			const record = sanitizeUserSettings({ version: 1, dictation, general: { autoUpdate: false } });
			assert.deepEqual(record?.dictation, dictation);
			assert.equal(resolveDictationRouting(record?.dictation, true).configuration, null);
			assert.equal(record?.general?.autoUpdate, false);
		}
	});
});

const testData = mkdtempSync(path.join(tmpdir(), "lh-dictation-settings-"));
process.env.LH_DATA_DIR = testData;
after(() => { rmSync(testData, { recursive: true, force: true }); });
const { readSettings, writeSettings } = await import("../src/store/settings.ts");

it("the section route persists language independently and rejects unsupported values without writing", async () => {
	const { PUT } = await import("../app/api/settings/[section]/route.ts");
	writeSettings({ version: 1, general: { autoUpdate: false } });
	const put = (language: string) => PUT(new Request("http://localhost/api/settings/dictation", {
		method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ language }),
	}), { params: Promise.resolve({ section: "dictation" }) });
	assert.equal((await put("pl")).status, 200);
	const saved = { version: 1, dictation: { language: "pl", elevenlabsLanguage: "auto", openaiLanguage: "multi", groqLanguage: "multi", customLanguage: "multi" }, general: { autoUpdate: false } };
	assert.deepEqual(readSettings(), saved);
	assert.equal((await put("unsupported")).status, 400);
	assert.deepEqual(readSettings(), saved);
	const general = await PUT(new Request("http://localhost/api/settings/general", {
		method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ autoUpdate: true }),
	}), { params: Promise.resolve({ section: "general" }) });
	assert.equal(general.status, 200);
	assert.deepEqual(readSettings(), { ...saved, general: { autoUpdate: true } }, "auto-update cannot erase dictation language");
	const putPreferences = (dictation: unknown) => PUT(new Request("http://localhost/api/settings/dictation", {
		method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(dictation),
	}), { params: Promise.resolve({ section: "dictation" }) });
	const preference = { language: "pl", provider: "elevenlabs", elevenlabsLanguage: "auto" };
	assert.equal((await putPreferences(preference)).status, 200);
	const providerRecord = { ...saved, general: { autoUpdate: true }, dictation: { ...saved.dictation, ...preference } };
	assert.deepEqual(readSettings(), providerRecord, "provider selection persists alongside the legacy Deepgram language");
	assert.equal((await putPreferences({ ...preference, elevenlabsLanguage: "en-GB" })).status, 400);
	assert.deepEqual(readSettings(), providerRecord, "invalid provider-specific writes cannot change saved preferences");
});

it("provider preferences preserve legacy Deepgram language and reject invalid ElevenLabs writes", () => {
	assert.deepEqual(resolveSettings({ version: 1, dictation: { language: "pl" } }).dictation,
		{ language: "pl", provider: undefined, elevenlabsLanguage: "auto" });
	const preference = { language: "en-GB", provider: "elevenlabs", elevenlabsLanguage: "auto" } as const;
	assert.deepEqual(parseDictationSettingsBody(preference), { ok: true, settings: preference });
	assert.deepEqual(sanitizeUserSettings({ version: 1, dictation: preference })?.dictation, preference);
	for (const value of [{ provider: "other" }, { elevenlabsLanguage: "unknown" }, { elevenlabsLanguage: "en-GB" }]) {
		assert.equal(parseDictationSettingsBody(value).ok, false);
	}
});

// Canonical list linked by the Scribe v3 Live model catalog:
// https://elevenlabs.io/docs/overview/capabilities/speech-to-text#supported-languages
it("settings persist documented Scribe languages and distinct Automatic/Multilingual modes", async () => {
	const codes = "afr amh ara hye asm ast aze bel ben bos bul mya yue cat ceb nya hrv ces dan nld eng est fil fin fra ful glg lug kat deu ell guj hau heb hin hun isl ibo ind gle ita jpn jav kea kan kaz khm kor kur kir lao lav lin lit luo ltz mkd msa mal mlt zho mri mar mon nep nso nor oci ori pus fas pol por pan ron rus srp sna snd sin slk slv som spa swa swe tam tgk tel tha tur ukr umb urd uzb vie cym wol xho zul".split(" ");
	const { PUT } = await import("../app/api/settings/[section]/route.ts");
	for (const elevenlabsLanguage of ["auto", "multi", ...codes]) {
		const preference = { language: "en-GB", provider: "elevenlabs", elevenlabsLanguage };
		const response = await PUT(new Request("http://localhost/api/settings/dictation", {
			method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(preference),
		}), { params: Promise.resolve({ section: "dictation" }) });
		assert.equal(response.status, 200, elevenlabsLanguage);
		assert.equal(resolveSettings(readSettings()).dictation.elevenlabsLanguage, elevenlabsLanguage);
		assert.equal(resolveSettings(readSettings()).dictation.language, "en-GB");
	}
});

it("provider-specific validation cannot erase saved preferences through invalid writes or invalid stored fields", async () => {
	const { PUT } = await import("../app/api/settings/[section]/route.ts");
	const saved = { version: 1, dictation: { provider: "elevenlabs", language: "en-GB", elevenlabsLanguage: "multi" } } as const;
	writeSettings(saved);
	for (const elevenlabsLanguage of ["en-GB", "pt-BR", "zh-Hant", "yor", "cmn", "unknown", null, 3, [], {}]) {
		const response = await PUT(new Request("http://localhost/api/settings/dictation", {
			method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...saved.dictation, elevenlabsLanguage }),
		}), { params: Promise.resolve({ section: "dictation" }) });
		assert.equal(response.status, 400, String(elevenlabsLanguage));
		assert.deepEqual(readSettings(), saved);
		assert.equal(resolveDictationRouting(sanitizeUserSettings({ ...saved, dictation: { ...saved.dictation, elevenlabsLanguage } })?.dictation).configuration, null);
	}
	assert.equal(parseDictationSettingsBody({ language: "eng" }).ok, false, "ElevenLabs codes cannot become Deepgram preferences");
});
