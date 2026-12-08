import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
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
beforeEach(() => { fs.writeFileSync(authFile, JSON.stringify({ OPENAI_API_KEY: "fake-openai" })); writeSettings({ version: 1, dictation: { engine: "openai", openaiLanguage: "en" } }); });
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
function recording(snapshot = config, options: RequestInit = {}) { return new Request("http://localhost/api/stt/transcribe/openai", { method: "POST", body: pcm, ...options, headers: { "content-type": "application/octet-stream", "x-dictation-config": encodeURIComponent(JSON.stringify(snapshot)), ...options.headers } }); }

test("OpenAI receives one server-generated WAV, existing server credential, upstream model and effective language", async () => {
	const response = await batchTranscriptionPost(recording(), "openai", {
		fetchFn: async (url, init) => {
			assert.equal(url, "https://api.openai.com/v1/audio/transcriptions"); assert.equal(init?.redirect, "error");
			assert.deepEqual(init?.headers, { Authorization: "Bearer fake-openai" });
			const form = init?.body as FormData; assert.equal(form.get("model"), "gpt-transcribe"); assert.equal(form.get("language"), "en");
			const file = form.get("file") as Blob; const bytes = Buffer.from(await file.arrayBuffer());
			assert.equal(bytes.subarray(0, 4).toString(), "RIFF"); assert.equal(bytes.readUInt32LE(24), 16000); assert.equal(bytes.readUInt16LE(22), 1); assert.equal(bytes.readUInt16LE(34), 16); assert.deepEqual(bytes.subarray(44), Buffer.from(pcm));
			return Response.json({ text: "Hello world" });
		}
	});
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
	for (const engine of ["deepgram", "elevenlabs", "bad"]) assert.equal((await batchTranscriptionPost(recording(), engine, { fetchFn: never })).status, 404);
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
	const abort = new AbortController(); const body = new ReadableStream<Uint8Array>({ start() { } });
	const pending = batchTranscriptionPost(recording(config, { body, signal: abort.signal, duplex: "half" } as RequestInit), "openai", { fetchFn: never }); abort.abort();
	assert.equal((await pending).status, 499);
	assert.deepEqual(fs.readdirSync(path.join(tmp, "data")), ["settings.json"]);
});
test("cross-site requests are refused before audio or credential processing", async () => {
	assert.equal((await batchTranscriptionPost(recording(config, { headers: { origin: "http://attacker.invalid" } }), "openai", { fetchFn: never })).status, 403);
});

test("five-minute transcription deadline cancels provider work and returns an explicit timeout", async t => {
 const timeout = new AbortController();
 t.mock.method(AbortSignal, "timeout", (milliseconds: number) => { assert.equal(milliseconds, 300_000); return timeout.signal; });
 const pending = batchTranscriptionPost(recording(), "openai", { fetchFn: async (_url, init) => new Promise((_resolve, reject) => { init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason), { once: true }); timeout.abort(new DOMException("deadline", "TimeoutError")); }) });
 const response = await pending; assert.equal(response.status, 504); assert.equal((await response.json()).message, "Transcription timed out.");
});
test("request cancellation propagates through a pending provider response stream", async () => {
 const abort = new AbortController(); let providerSignal: AbortSignal | undefined;
 const pending = batchTranscriptionPost(recording(config, { signal: abort.signal }), "openai", { fetchFn: async (_url, init) => { providerSignal = init!.signal!; return new Response(new ReadableStream({ start() { queueMicrotask(() => abort.abort()); } })); } });
 assert.equal((await pending).status, 499); assert.equal(providerSignal?.aborted, true);
});
test("oversized diagnostic bodies retain safe actionable quota guidance", async () => {
 const response = await batchTranscriptionPost(recording(), "openai", { fetchFn: async () => new Response("PRIVATE ACCOUNT ".repeat(2000), { status: 429 }) });
 const message = (await response.json()).message; assert.match(message, /credits, billing, rate limits/); assert.doesNotMatch(message, /PRIVATE/);
});

test("OpenAI authentication failure identifies its own credential recovery without upstream details", async () => {
 const response = await batchTranscriptionPost(recording(), "openai", { fetchFn: async () => Response.json({ error: { message: "PRIVATE API KEY ACCOUNT" } }, { status: 401 }) });
 assert.equal(response.status, 502); const message = (await response.json()).message;
 assert.match(message, /OpenAI rejected authentication \(401\).*OpenAI API key in Settings/); assert.doesNotMatch(message, /PRIVATE/);
});

test("dictation-only partial PUT preserves explicit routing, migrated effective hints and future configuration", async () => {
 fs.writeFileSync(authFile, JSON.stringify({ OPENAI_API_KEY: "fake-openai", DEEPGRAM_API_KEY: "fake-deepgram" }));
 writeSettings({ version: 1, dictation: { engine: "openai", language: "en-GB", groqLanguage: "fr", customModel: "kept", customBaseUrl: "http://localhost:8000/v1", futureSetup: { installed: true } } });
 const put = (body: unknown) => putSettings(new Request("http://localhost/api/settings/dictation", { method: "PUT", body: JSON.stringify(body) }), { params: Promise.resolve({ section: "dictation" }) });
 const saved = await put({ language: "pl" }); assert.equal(saved.status, 200);
 const body = await saved.json(); const prefs = body.settings.dictation;
 assert.equal(prefs.engine, "openai"); assert.equal(prefs.language, "pl"); assert.equal(prefs.openaiLanguage, "en"); assert.equal(prefs.groqLanguage, "fr"); assert.equal(prefs.customModel, "kept"); assert.deepEqual(prefs.futureSetup, { installed: true });
 assert.equal((await (await getSettings()).json()).dictationRouting.configuration.language, "en");
 assert.equal((await put({ provider: "deepgram" })).status, 400, "legacy writes cannot create a conflict or reroute to keyed inference");
 assert.equal((await put({ language: null })).status, 400);
 assert.deepEqual((await (await getSettings()).json()).settings.dictation, prefs);
 assert.equal((await put({ engine: "elevenlabs" })).status, 200);
 const switched = (await (await getSettings()).json()).settings.dictation;
 assert.equal(switched.engine, "elevenlabs"); assert.equal(switched.openaiLanguage, "en"); assert.equal(switched.customModel, "kept"); assert.deepEqual(switched.futureSetup, { installed: true });
});

test("partial writes cannot silently repair whole-file corruption into keyed routing; explicit engine choice can", async () => {
 fs.writeFileSync(authFile, JSON.stringify({ OPENAI_API_KEY: "fake-openai", DEEPGRAM_API_KEY: "fake-deepgram" }));
 fs.writeFileSync(SETTINGS_FILE, "{");
 const put = (body: unknown) => putSettings(new Request("http://localhost/api/settings/dictation", { method: "PUT", body: JSON.stringify(body) }), { params: Promise.resolve({ section: "dictation" }) });
 assert.equal((await put({ language: "pl" })).status, 400);
 assert.equal((await (await getSettings()).json()).dictationRouting.configuration, null);
 assert.equal((await put({ engine: "openai" })).status, 200);
 assert.equal((await (await getSettings()).json()).dictationRouting.configuration.engine, "openai");
});

test("Groq receives its existing credential, selected Whisper model and projected independent language", async () => {
 fs.writeFileSync(authFile, JSON.stringify({ GROQ_API_KEY: "fake-groq", OPENAI_API_KEY: "not-groq" }));
 writeSettings({ version: 1, dictation: { engine: "groq", groqModel: "whisper-large-v3", groqLanguage: "zh-TW", language: "pl" } });
 const snapshot: DictationRunConfig = { ...config, engine: "groq", language: "zh", groqModel: "whisper-large-v3" };
 const res = await batchTranscriptionPost(recording(snapshot), "groq", { fetchFn: async (url, init) => {
  assert.equal(url, "https://api.groq.com/openai/v1/audio/transcriptions");
  assert.deepEqual(init?.headers, { Authorization: "Bearer fake-groq" }); assert.equal(init?.redirect, "error");
  const form = init?.body as FormData; assert.equal(form.get("model"), "whisper-large-v3"); assert.equal(form.get("language"), "zh");
  assert.deepEqual(Buffer.from(await (form.get("file") as Blob).arrayBuffer()).subarray(44), Buffer.from(pcm));
  return Response.json({ text: "Groq words" });
 } });
 assert.equal(res.status, 200); assert.deepEqual(await res.json(), { text: "Groq words" });
});

test("custom key is endpoint-bound, hidden from inventory, cleared before URL publication and not restored by switching back", async () => {
 const { customSttKeyGet, customSttKeyMutation } = await import("../src/server/custom-stt-key.ts");
 const { GET: keysGet } = await import("../app/api/keys/route.ts");
 const put = (body: unknown) => putSettings(new Request("http://localhost/api/settings/dictation", { method: "PUT", body: JSON.stringify(body) }), { params: Promise.resolve({ section: "dictation" }) });
 const mutate = (baseUrl: string, key = "dedicated-secret") => customSttKeyMutation(new Request("http://localhost/api/stt/custom-key", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ baseUrl, key }) }));
 assert.equal((await put({ engine: "custom", customBaseUrl: " HTTP://LOCALHOST:8000/v1/ ", customModel: " whisper " })).status, 200);
 let prefs = (await (await getSettings()).json()).settings.dictation;
 assert.equal(prefs.customBaseUrl, "http://localhost:8000/v1"); assert.equal(prefs.customModel, "whisper");
 assert.equal((await mutate("http://localhost:8000/v1")).status, 200);
 assert.deepEqual(await customSttKeyGet(new Request("http://localhost/api/stt/custom-key")).json(), { keyPresent: true });
 assert.doesNotMatch(JSON.stringify(await (await keysGet()).json()), /dedicated-secret|customStt/);
 assert.equal((await put({ engine: "groq" })).status, 200);
 assert.equal((await put({ engine: "custom" })).status, 200);
 assert.deepEqual(await customSttKeyGet(new Request("http://localhost/api/stt/custom-key")).json(), { keyPresent: true });
 assert.equal((await put({ customBaseUrl: "http://localhost:8001/v1" })).status, 200);
 assert.equal((await mutate("http://localhost:8000/v1")).status, 409);
 assert.equal((await put({ customBaseUrl: "http://localhost:8000/v1" })).status, 200);
 assert.deepEqual(await customSttKeyGet(new Request("http://localhost/api/stt/custom-key")).json(), { keyPresent: false });
});

test("custom transcription uses configured API base/model, optional dedicated key and independent automatic language", async () => {
 const { customSttKeyMutation } = await import("../src/server/custom-stt-key.ts");
 const snapshot: DictationRunConfig = { ...config, engine: "custom", language: "multi", customBaseUrl: "http://localhost:8000/prefix/v1", customModel: "my-whisper" };
 writeSettings({ version: 1, dictation: { engine: "custom", customLanguage: "multi", customBaseUrl: snapshot.customBaseUrl, customModel: snapshot.customModel } });
 fs.writeFileSync(authFile, JSON.stringify({ OPENAI_API_KEY: "not-custom", GROQ_API_KEY: "not-custom", CUSTOM_API_KEY: "not-custom" }));
 for (const key of [undefined, "dedicated-secret"]) {
  if (key) assert.equal((await customSttKeyMutation(new Request("http://localhost/api/stt/custom-key", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ baseUrl: snapshot.customBaseUrl, key }) }))).status, 200);
  const res = await batchTranscriptionPost(recording(snapshot), "custom", { fetchFn: async (url, init) => {
   assert.equal(url, "http://localhost:8000/prefix/v1/audio/transcriptions"); assert.equal(init?.redirect, "error");
   assert.deepEqual(init?.headers, key ? { Authorization: "Bearer dedicated-secret" } : undefined);
   const form = init?.body as FormData; assert.equal(form.get("model"), "my-whisper"); assert.equal(form.has("language"), false);
   assert.deepEqual(Buffer.from(await (form.get("file") as Blob).arrayBuffer()).subarray(44), Buffer.from(pcm));
   return Response.json({ text: "Custom words" });
  } });
  assert.equal(res.status, 200); assert.deepEqual(await res.json(), { text: "Custom words" });
 }
});

test("explicit engine choice repairs invalid known custom setup while preserving unrelated valid preferences", async () => {
 fs.writeFileSync(SETTINGS_FILE, JSON.stringify({ version: 1, dictation: { engine: "custom", customBaseUrl: "not-an-http-url", customModel: "x".repeat(257), groqLanguage: "fr", futureSetup: { keep: true } } }));
 const res = await putSettings(new Request("http://localhost/api/settings/dictation", { method: "PUT", body: JSON.stringify({ engine: "groq" }) }), { params: Promise.resolve({ section: "dictation" }) });
 assert.equal(res.status, 200);
 const prefs = (await res.json()).settings.dictation; assert.equal(prefs.engine, "groq"); assert.equal(prefs.customBaseUrl, undefined); assert.equal(prefs.customModel, undefined);
 assert.equal(prefs.groqLanguage, "fr"); assert.deepEqual(prefs.futureSetup, { keep: true });
});

for (const engine of ["groq", "custom"] as const) {
 const snapshot: DictationRunConfig = { ...config, engine, language: "multi", customBaseUrl: "http://localhost:8000/v1", customModel: "my-model" };
 function configure() {
  fs.writeFileSync(authFile, JSON.stringify({ GROQ_API_KEY: "fake-groq", OPENAI_API_KEY: "not-custom" }));
  writeSettings({ version: 1, dictation: { engine, groqLanguage: "multi", customLanguage: "multi", customBaseUrl: snapshot.customBaseUrl, customModel: snapshot.customModel } });
 }
 test(`${engine} rejects changes to its relevant configuration before and after upload, without forwarding`, async () => {
  const changed = engine === "groq" ? { groqModel: "whisper-large-v3" as const } : { customBaseUrl: "http://localhost:8001/v1", customModel: "changed-model" };
  configure(); writeSettings({ version: 1, dictation: { engine, groqLanguage: "multi", customLanguage: "multi", customBaseUrl: snapshot.customBaseUrl, customModel: snapshot.customModel, ...changed } });
  assert.equal((await batchTranscriptionPost(recording(snapshot), engine, { fetchFn: never })).status, 409);
  configure();
  const body = new ReadableStream<Uint8Array>({ pull(controller) { writeSettings({ version: 1, dictation: { engine, groqLanguage: "multi", customLanguage: "multi", ...changed } }); controller.enqueue(pcm); controller.close(); } });
  assert.equal((await batchTranscriptionPost(recording(snapshot, { body, duplex: "half" } as RequestInit), engine, { fetchFn: never })).status, 409);
 });
 test(`${engine} bounds actual upload/response bytes and refuses malformed or provider-error responses safely`, async () => {
  configure();
  const body = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array(DICTATION_MAX_PCM_BYTES + 2)); controller.close(); } });
  assert.equal((await batchTranscriptionPost(recording(snapshot, { body, duplex: "half" } as RequestInit), engine, { fetchFn: never })).status, 413);
  for (const reply of [() => Response.json({ text: 3 }), () => new Response("{broken"), () => new Response("x".repeat(1024 * 1024 + 1)), () => Response.json({ error: { code: "insufficient_quota", message: "PRIVATE SECRET" } }, { status: 429 })]) {
   const res = await batchTranscriptionPost(recording(snapshot), engine, { fetchFn: async () => reply() });
   assert.equal(res.status, 502); assert.doesNotMatch(JSON.stringify(await res.json()), /PRIVATE|SECRET|OpenAI/);
  }
 });
 test(`${engine} cancellation interrupts upload and a pending provider response; deadline remains five minutes`, async t => {
  configure(); const abort = new AbortController();
  const body = new ReadableStream<Uint8Array>({ start() {} });
  const upload = batchTranscriptionPost(recording(snapshot, { body, duplex: "half", signal: abort.signal } as RequestInit), engine, { fetchFn: never });
  abort.abort(); assert.equal((await upload).status, 499);
  const cancel = new AbortController(); let forwarded: AbortSignal | null | undefined;
  const response = batchTranscriptionPost(recording(snapshot, { signal: cancel.signal }), engine, { fetchFn: async (_url, init) => { forwarded = init!.signal; return new Response(new ReadableStream({ start() { queueMicrotask(() => cancel.abort()); } })); } });
  assert.equal((await response).status, 499); assert.equal(forwarded?.aborted, true);
  const deadline = new AbortController();
  t.mock.method(AbortSignal, "timeout", (ms: number) => { assert.equal(ms, 300_000); return deadline.signal; });
  const timed = batchTranscriptionPost(recording(snapshot), engine, { fetchFn: async (_url, init) => new Promise((_resolve, reject) => { init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason), { once: true }); deadline.abort(); }) });
  assert.equal((await timed).status, 504);
 });
}

test("Groq defaults to turbo with Automatic and never borrows an OpenAI credential", async () => {
 writeSettings({ version: 1, dictation: { engine: "groq" } });
 const snapshot: DictationRunConfig = { ...config, engine: "groq", language: "multi" };
 assert.equal((await batchTranscriptionPost(recording(snapshot), "groq", { fetchFn: never })).status, 503);
 fs.writeFileSync(authFile, JSON.stringify({ GROQ_API_KEY: "fake-groq" }));
 assert.equal((await batchTranscriptionPost(recording(snapshot), "groq", { fetchFn: async (_url, init) => { const form = init!.body as FormData; assert.equal(form.get("model"), "whisper-large-v3-turbo"); assert.equal(form.has("language"), false); return Response.json({ text: "default" }); } })).status, 200);
});

test("custom credential mutation rereads endpoint after delayed body, checks access/shape/size and preserves corrupt storage", async () => {
 const { customSttKeyMutation, customSttKeyGet } = await import("../src/server/custom-stt-key.ts");
 const base = "http://localhost:8000/v1";
 writeSettings({ version: 1, dictation: { engine: "custom", customBaseUrl: base, customModel: "m" } });
 const mutate = (options: RequestInit) => customSttKeyMutation(new Request("http://localhost/api/stt/custom-key", { method: "PUT", body: JSON.stringify({ baseUrl: base, key: "fake-key" }), ...options, headers: { "content-type": "application/json", ...options.headers } }));
 assert.equal((await mutate({ headers: { origin: "http://evil.invalid" } })).status, 403);
 assert.equal(customSttKeyGet(new Request("http://evil.invalid/api/stt/custom-key")).status, 403);
 assert.equal((await mutate({ body: "x".repeat(33 * 1024) })).status, 413);
 assert.equal((await mutate({ body: "{" })).status, 400);
 assert.equal((await mutate({ body: JSON.stringify({ baseUrl: base, key: "bad\nkey" }) })).status, 400);
 const body = new ReadableStream<Uint8Array>({ start(controller) { writeSettings({ version: 1, dictation: { engine: "custom", customBaseUrl: "http://localhost:8001/v1", customModel: "m" } }); controller.enqueue(new TextEncoder().encode(JSON.stringify({ baseUrl: base, key: "late-key" }))); controller.close(); } });
 assert.equal((await mutate({ body, duplex: "half" } as RequestInit)).status, 409);
 writeSettings({ version: 1, dictation: { engine: "custom", customBaseUrl: base, customModel: "m" } });
 fs.writeFileSync(authFile, "{corrupt"); assert.equal((await mutate({})).status, 500); assert.equal(fs.readFileSync(authFile, "utf8"), "{corrupt");
 const res = await putSettings(new Request("http://localhost/api/settings/dictation", { method: "PUT", body: JSON.stringify({ customBaseUrl: "http://localhost:8002/v1" }) }), { params: Promise.resolve({ section: "dictation" }) });
 assert.equal(res.status, 500); assert.equal((await (await getSettings()).json()).settings.dictation.customBaseUrl, base, "failed key invalidation cannot publish another endpoint");
});

test("custom forwarding refuses real HTTP redirects without delivering audio or credentials to the redirect target", async () => {
 const { createServer } = await import("node:http");
 const { customSttKeyMutation } = await import("../src/server/custom-stt-key.ts");
 let redirected = false; let authorization: string | undefined;
 const server = createServer((request, response) => {
  if (request.url === "/leak") { redirected = true; response.end('{"text":"must not deliver"}'); return; }
  authorization = request.headers.authorization; request.resume();
  response.writeHead(307, { location: "/leak" }); response.end();
 });
 server.listen(0, "127.0.0.1"); await once(server, "listening");
 try {
  const address = server.address(); assert.ok(address && typeof address === "object");
  const base = `http://127.0.0.1:${address.port}/v1`;
  writeSettings({ version: 1, dictation: { engine: "custom", customBaseUrl: base, customModel: "fixture-model", customLanguage: "multi" } });
  assert.equal((await customSttKeyMutation(new Request("http://localhost/api/stt/custom-key", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ baseUrl: base, key: "dedicated-fake" }) }))).status, 200);
  const snapshot: DictationRunConfig = { ...config, engine: "custom", language: "multi", customBaseUrl: base, customModel: "fixture-model" };
  assert.equal((await batchTranscriptionPost(recording(snapshot), "custom")).status, 502);
  assert.equal(authorization, "Bearer dedicated-fake"); assert.equal(redirected, false);
 } finally { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});

test("Parakeet sends exact bounded PCM to host inference without cloud keys or forwarding", async () => {
 writeSettings({ version: 1, dictation: { engine: "parakeet", language: "fr" } });
 const snapshot = { ...config, engine: "parakeet" as const, language: "multi" as const };
 const response = await batchTranscriptionPost(recording(snapshot), "parakeet", {
  fetchFn: never,
  transcribeLocal: async (audio, signal) => { assert.deepEqual(audio, pcm); assert.equal(signal.aborted, false); return "Host transcript"; },
 });
 assert.equal(response.status, 200); assert.deepEqual(await response.json(), { text: "Host transcript" });
});

test("Parakeet setup/native failures stay explicit and never forward to a cloud provider", async () => {
 writeSettings({ version: 1, dictation: { engine: "parakeet" } });
 const snapshot = { ...config, engine: "parakeet" as const, language: "multi" as const };
 for (const reason of ["not downloaded", "checksum mismatch", "worker crashed", "busy", "PRIVATE /model/path"]) {
  const response = await batchTranscriptionPost(recording(snapshot), "parakeet", { fetchFn: never, transcribeLocal: async () => { throw new Error(reason); } });
  assert.equal(response.status, 502); const message = (await response.json()).message;
  assert.match(message, /Parakeet.*speech model in Settings.*No cloud/); assert.doesNotMatch(message, /PRIVATE/);
 }
});

test("Parakeet enforces upload bounds, stale routing, cancellation and transcription timeout before returning success", async t => {
 writeSettings({ version: 1, dictation: { engine: "parakeet" } });
 const snapshot = { ...config, engine: "parakeet" as const, language: "multi" as const };
 let calls = 0;
 const native = async () => { calls++; return "host"; };
 const run = (options: RequestInit = {}) => batchTranscriptionPost(recording(snapshot, options), "parakeet", { fetchFn: never, transcribeLocal: native });
 assert.equal((await run({ headers: { origin: "http://attacker.invalid" } })).status, 403);
 assert.equal((await run({ body: new Uint8Array(1) })).status, 400);
 assert.equal((await run({ body: new Uint8Array(DICTATION_MAX_PCM_BYTES + 2) })).status, 413);
 assert.equal((await run({ headers: { "x-dictation-config": encodeURIComponent(JSON.stringify({ ...snapshot, language: "en" })) } })).status, 400);
 const body = new ReadableStream<Uint8Array>({ pull(controller) { writeSettings({ version: 1, dictation: { engine: "openai" } }); controller.enqueue(pcm); controller.close(); } });
 assert.equal((await run({ body, duplex: "half" } as RequestInit)).status, 409); assert.equal(calls, 0);
 writeSettings({ version: 1, dictation: { engine: "parakeet", language: "pl", openaiLanguage: "fr" } });
 assert.equal((await run()).status, 200, "unrelated independent language changes do not invalidate Automatic Parakeet");
 const abort = new AbortController();
 const pending = batchTranscriptionPost(recording(snapshot, { signal: abort.signal }), "parakeet", { fetchFn: never, transcribeLocal: async (_pcm, signal) => { abort.abort(); signal.throwIfAborted(); return "never"; } });
 assert.equal((await pending).status, 499);
 const timeout = new AbortController();
 t.mock.method(AbortSignal, "timeout", () => timeout.signal);
 const timed = await batchTranscriptionPost(recording(snapshot), "parakeet", { fetchFn: never, transcribeLocal: async (_pcm, signal) => { timeout.abort(); signal.throwIfAborted(); return "never"; } });
 assert.equal(timed.status, 504);
 assert.deepEqual(fs.readdirSync(path.join(tmp, "data")), ["settings.json"], "no captured audio on disk");
});
