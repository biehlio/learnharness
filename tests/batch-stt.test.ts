import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, test } from "node:test";
import { DICTATION_MAX_PCM_BYTES, type DictationRunConfig } from "../src/core/index.ts";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lh-batch28-"));
const authFile = path.join(tmp, "auth.json");
process.env.LH_AUTH_FILE = authFile; process.env.LH_DATA_DIR = path.join(tmp, "data"); process.env.LH_IGNORE_ENV_KEYS = "1";
fs.writeFileSync(authFile, JSON.stringify({ OPENAI_API_KEY: "fake-openai" }));
const { batchTranscriptionPost } = await import("../src/server/batch-stt.ts");
const { writeSettings } = await import("../src/store/settings.ts");
const { GET: getSettings } = await import("../app/api/settings/route.ts");
const { PUT: putSettings } = await import("../app/api/settings/[section]/route.ts");
const { SETTINGS_FILE } = await import("../config.ts");
const config: DictationRunConfig = { engine: "openai", language: "en", elevenlabsLanguage: "auto", groqModel: "whisper-large-v3-turbo", customBaseUrl: "", customModel: "" };
const pcm = new Uint8Array([0, 0, 1, 128, 255, 127]);
const never: typeof fetch = async () => { assert.fail("unexpected transcription forwarding"); };
beforeEach(() => { writeSettings({ version: 1, dictation: { engine: "openai", openaiLanguage: "en" } }); });
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
function recording(snapshot = config, options: RequestInit = {}) { return new Request("http://localhost/api/stt/transcribe/openai", { method: "POST", body: pcm, ...options, headers: { "content-type": "application/octet-stream", "x-dictation-config": encodeURIComponent(JSON.stringify(snapshot)), ...options.headers } }); }

test("OpenAI receives one server-generated WAV, existing server credential, upstream model and effective language", async () => {
 const response = await batchTranscriptionPost(recording(), "openai", { fetchFn: async (url, init) => {
  assert.equal(url, "https://api.openai.com/v1/audio/transcriptions"); assert.equal(init?.redirect, "error");
  assert.deepEqual(init?.headers, { Authorization: "Bearer fake-openai" });
  const form = init?.body as FormData; assert.equal(form.get("model"), "gpt-transcribe"); assert.equal(form.get("language"), "en");
  const file = form.get("file") as Blob; const bytes = Buffer.from(await file.arrayBuffer());
  assert.equal(bytes.subarray(0, 4).toString(), "RIFF"); assert.equal(bytes.readUInt32LE(24), 16000); assert.equal(bytes.readUInt16LE(22), 1); assert.equal(bytes.readUInt16LE(34), 16); assert.deepEqual(bytes.subarray(44), Buffer.from(pcm));
  return Response.json({ text: "Hello world" });
 } });
 assert.equal(response.status, 200); assert.deepEqual(await response.json(), { text: "Hello world" });
});
test("Automatic omits language, unrelated saved future configuration survives and does not alter OpenAI routing", async () => {
 writeSettings({ version: 1, dictation: { engine: "openai", openaiLanguage: "multi", customModel: "saved", customBaseUrl: "http://localhost:8000/v1", groqModel: "whisper-large-v3" } });
 const res = await batchTranscriptionPost(recording({ ...config, language: "multi", customModel: "saved", customBaseUrl: "http://localhost:8000/v1", groqModel: "whisper-large-v3" }), "openai", { fetchFn: async (_url, init) => { assert.equal((init?.body as FormData).has("language"), false); return Response.json({ text: "Bonjour" }); } });
 assert.equal(res.status, 200);
});
test("fresh settings API never infers selection from OpenAI; raw malformed/conflicting choices survive unrelated writes", async () => {
 writeSettings({ version: 1 }); let body = await (await getSettings()).json(); assert.equal(body.dictationRouting.configuration, null);
 for (const dictation of [{ engine: "openai", provider: "deepgram" }, { engine: "bad" }, { language: null }]) {
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify({ version: 1, dictation }));
  body = await (await getSettings()).json(); assert.equal(body.dictationRouting.configuration, null); assert.ok(body.dictationRouting.error);
  await putSettings(new Request("http://localhost/api/settings/general", { method: "PUT", body: JSON.stringify({ autoUpdate: false }) }), { params: Promise.resolve({ section: "general" }) });
  assert.deepEqual((await (await getSettings()).json()).settings.dictation, dictation);
 }
 const response = await putSettings(new Request("http://localhost/api/settings/dictation", { method: "PUT", body: JSON.stringify({ engine: "openai", openaiLanguage: "fr", customModel: "kept" }) }), { params: Promise.resolve({ section: "dictation" }) });
 assert.equal(response.status, 200); body = await (await getSettings()).json(); assert.equal(body.dictationRouting.configuration.language, "fr"); assert.equal(body.settings.dictation.customModel, "kept");
});
test("reject malformed snapshot, stale route and unsupported engines before forwarding", async () => {
 for (const engine of ["deepgram", "elevenlabs", "parakeet", "groq", "custom", "bad"]) assert.equal((await batchTranscriptionPost(recording(), engine, { fetchFn: never })).status, 404);
 assert.equal((await batchTranscriptionPost(recording(config, { headers: { "x-dictation-config": "%" } }), "openai", { fetchFn: never })).status, 400);
 assert.equal((await batchTranscriptionPost(recording({ ...config, language: "fr" }), "openai", { fetchFn: never })).status, 409);
 writeSettings({ version: 1, dictation: { engine: "elevenlabs" } });
 assert.equal((await batchTranscriptionPost(recording(), "openai", { fetchFn: never })).status, 409);
});
test("recheck effective configuration after streamed upload immediately before forwarding", async () => {
 const body = new ReadableStream<Uint8Array>({ pull(controller) { writeSettings({ version: 1, dictation: { engine: "openai", openaiLanguage: "fr" } }); controller.enqueue(pcm); controller.close(); } });
 const response = await batchTranscriptionPost(recording(config, { body, duplex: "half" } as RequestInit), "openai", { fetchFn: never }); assert.equal(response.status, 409);
});
test("reject empty, odd, oversized or non-PCM bodies and count actual streamed bytes", async () => {
 for (const body of [new Uint8Array(), new Uint8Array(1)]) assert.equal((await batchTranscriptionPost(recording(config, { body }), "openai", { fetchFn: never })).status, 400);
 assert.equal((await batchTranscriptionPost(recording(config, { headers: { "content-type": "audio/wav" } }), "openai", { fetchFn: never })).status, 415);
 assert.equal((await batchTranscriptionPost(recording(config, { headers: { "content-length": String(DICTATION_MAX_PCM_BYTES + 2) } }), "openai", { fetchFn: never })).status, 413);
 assert.equal((await batchTranscriptionPost(recording(config, { headers: { "content-length": "2" } }), "openai", { fetchFn: never })).status, 400);
 let cancelled = false; const body = new ReadableStream<Uint8Array>({ pull(controller) { controller.enqueue(new Uint8Array(DICTATION_MAX_PCM_BYTES + 2)); }, cancel() { cancelled = true; } });
 assert.equal((await batchTranscriptionPost(recording(config, { body, duplex: "half" } as RequestInit), "openai", { fetchFn: never })).status, 413); assert.equal(cancelled, true);
});
for (const [code, phrase] of [["insufficient_quota", "quota exhausted"], ["rate_limit_exceeded", "rate limit reached"], ["credit_balance_exhausted", "credits exhausted"], ["organization_spend_limit_exceeded", "organization API spend limit"], ["project_spend_limit_exceeded", "project API spend limit"], ["api_key_spend_limit_exceeded", "API key spend limit"], ["organization_usage_limit_exceeded", "organization API usage limit"], ["unknown", "Check API credits"]]) test(`safe actionable OpenAI error: ${code}`, async () => {
 const response = await batchTranscriptionPost(recording(), "openai", { fetchFn: async () => Response.json({ error: { code, message: "PRIVATE ACCOUNT DETAILS" } }, { status: 429 }) });
 assert.equal(response.status, 502); const body = await response.json(); assert.ok(body.message.includes(phrase)); assert.ok(!body.message.includes("PRIVATE"));
});
test("model access errors explain entitlement without upstream details", async () => {
 const response = await batchTranscriptionPost(recording(), "openai", { fetchFn: async () => Response.json({ error: { code: "model_not_found", message: "PRIVATE" } }, { status: 404 }) });
 assert.match((await response.json()).message, /access to gpt-transcribe/);
});
test("malformed, oversized and missing transcripts are errors, not successful empty completion", async () => {
 for (const reply of [() => Response.json({}), () => Response.json({ text: 3 }), () => new Response("{broken"), () => new Response("x".repeat(1024 * 1024 + 1))]) {
  const response = await batchTranscriptionPost(recording(), "openai", { fetchFn: async () => reply() }); assert.equal(response.status, 502);
 }
});
test("cancellation interrupts pending upload without forwarding or persisting audio", async () => {
 const abort = new AbortController(); const body = new ReadableStream<Uint8Array>({ start() {} });
 const pending = batchTranscriptionPost(recording(config, { body, signal: abort.signal, duplex: "half" } as RequestInit), "openai", { fetchFn: never }); abort.abort();
 assert.equal((await pending).status, 499);
 assert.deepEqual(fs.readdirSync(path.join(tmp, "data")), ["settings.json"]);
});
test("cross-site requests are refused before audio or credential processing", async () => {
 assert.equal((await batchTranscriptionPost(recording(config, { headers: { origin: "http://attacker.invalid" } }), "openai", { fetchFn: never })).status, 403);
});
