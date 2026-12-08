import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
const root = fs.mkdtempSync(path.join(os.tmpdir(), "dictation28-"));
process.env.LH_DATA_DIR = root;
process.env.LH_AUTH_FILE = path.join(root, "auth.json");
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}");
const { readSettings, writeSettings, readDictationRouting } = await import("../src/store/settings.ts");
const { SETTINGS_FILE } = await import("../config.ts");
after(() => fs.rmSync(root, { recursive: true, force: true }));
test("routing migration preserves explicit choices, conflicts and independent batch language memory across writes", () => {
 for (const [dictation, engine] of [[{ provider: "elevenlabs" }, "elevenlabs"], [{ engine: "groq" }, "groq"], [{ engine: "openai", provider: "deepgram" }, null], [{ engine: "unknown" }, null]] as const) {
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify({ version: 1, dictation }));
  assert.equal(readDictationRouting(false).configuration?.engine ?? null, engine);
  writeSettings({ ...readSettings(), appearance: { proseFontSize: 18 } });
  assert.deepEqual(readSettings()?.dictation, dictation);
  assert.equal(readDictationRouting(false).configuration?.engine ?? null, engine);
 }
 fs.writeFileSync(SETTINGS_FILE, JSON.stringify({ version: 1, dictation: { engine: "openai", language: "en-GB", groqLanguage: "fr", customModel: "kept", customBaseUrl: "http://localhost:8000/v1" } }));
 const route = readDictationRouting(false);
 assert.equal(route.configuration?.engine, "openai");
 assert.equal(route.configuration?.language, "en");
 assert.equal(route.preferences.language, "en-GB");
 assert.equal(route.preferences.openaiLanguage, "en");
 assert.equal(route.preferences.groqLanguage, "fr");
 assert.equal(route.preferences.customLanguage, "multi");
 writeSettings({ ...readSettings(), dictation: route.preferences });
 assert.deepEqual(readDictationRouting(false), route);
});
test("fresh installs, malformed raw and keyed legacy routing fail closed without unrelated-key selection", () => {
 fs.rmSync(SETTINGS_FILE, { force: true });
 assert.equal(readDictationRouting(false).configuration, null);
 assert.equal(readDictationRouting(true).configuration?.engine, "deepgram");
 for (const raw of ["{", "null", '{"dictation":null}', '{"dictation":{"provider":"bad"}}', '{"dictation":{"language":null}}']) {
  fs.writeFileSync(SETTINGS_FILE, raw);
  assert.equal(readDictationRouting(true).configuration, null);
  assert.ok(readDictationRouting(true).error);
 }
});
