import assert from "node:assert/strict";
import { test } from "node:test";
import { createDictationLanguageStore } from "../components/dictation-preference.ts";
import { dictationEngineChoice, resolveDictationRouting, type UserSettings } from "../src/core/index.ts";
function deferred<T>() { let resolve!: (value: T) => void; return { promise: new Promise<T>(done => { resolve = done; }), resolve }; }
function server(initial: UserSettings | null = { version: 1, dictation: { provider: "deepgram", language: "en-GB" } }) {
	const state = { record: initial, reads: 0, failRead: false, failWrite: false, pending: undefined as Promise<Response> | undefined };
	const request: typeof fetch = async (url, init) => {
		if (url === "/api/keys") return Response.json({ keys: [{ id: "OPENAI_API_KEY", present: true }] });
		if (init?.method === "PUT") {
			if (state.pending) return state.pending;
			if (state.failWrite) return Response.json({}, { status: 500 });
			const patch = JSON.parse(init.body as string);
			const merged = { ...resolveDictationRouting(state.record?.dictation).preferences, ...patch };
			state.record = { version: 1, dictation: patch.engine ? dictationEngineChoice(merged, patch.engine) : merged };
		} else { state.reads++; if (state.failRead) return Response.json({}, { status: 500 }); }
		return Response.json({ settings: state.record, dictationRouting: resolveDictationRouting(state.record?.dictation) });
	};
	return { state, request };
}
test("confirmed writes publish to all readers without another display GET, but each capture confirms freshly", async () => {
	const { state, request } = server(); let notifications = 0;
	const store = createDictationLanguageStore(request, () => notifications++);
	await store.load(); const observed: string[] = [];
	const off = store.subscribe(() => observed.push(`${store.getSnapshot().language}:${store.getSnapshot().saving}`));
	assert.equal(await store.save("multi"), true);
	assert.equal(await store.getLanguage(), "multi"); assert.equal(state.reads, 1); assert.equal(notifications, 1);
	assert.ok(observed.includes("multi:true")); assert.equal(observed.at(-1), "multi:false");
	await store.getConfiguration(); await store.getConfiguration(); assert.equal(state.reads, 3); off();
});
test("cached display survives navigation, failed fresh confirmation blocks recording", async () => {
	const { state, request } = server(); const store = createDictationLanguageStore(request);
	await store.load(); state.failRead = true;
	assert.equal(await store.load(), "en-GB");
	await assert.rejects(store.getConfiguration(), /Could not load/);
	state.failRead = false; assert.equal((await store.getConfiguration()).engine, "deepgram");
});
for (const newestFirst of [false, true]) test(`overlapping display reads keep newest result: ${newestFirst}`, async () => {
	const responses: ((response: Response) => void)[] = [];
	const store = createDictationLanguageStore(() => new Promise(resolve => responses.push(resolve)));
	const first = store.load(); await Promise.resolve(); const second = store.load(true); await Promise.resolve();
	const old = Response.json({ settings: { version: 1, dictation: { engine: "deepgram", language: "pl" } } });
	const fresh = Response.json({ settings: { version: 1, dictation: { engine: "elevenlabs", language: "multi" } } });
	if (newestFirst) { responses[1]!(fresh); responses[0]!(old); } else { responses[0]!(old); responses[1]!(fresh); }
	assert.deepEqual(await Promise.all([first, second]), ["multi", "multi"]);
	assert.equal(store.getSnapshot().engine, "elevenlabs");
});
test("pending saves block capture and competing selections cannot inherit success", async () => {
	const { state, request } = server(); const store = createDictationLanguageStore(request); await store.load();
	const response = deferred<Response>(); state.pending = response.promise;
	const write = store.saveEngine("elevenlabs"); let started = false;
	const capture = store.getConfiguration().then(value => { started = true; return value; });
	await Promise.resolve(); assert.equal(started, false); assert.equal(await store.saveEngine("openai"), false);
	assert.equal(store.getSnapshot().engine, "deepgram");
	state.record = { version: 1, dictation: { ...store.getSnapshot().preferences, engine: "elevenlabs" } }; delete state.record.dictation!.provider;
	response.resolve(Response.json({ settings: state.record, dictationRouting: resolveDictationRouting(state.record?.dictation) })); assert.equal(await write, true);
	assert.equal((await capture).engine, "elevenlabs");
});
for (const failure of ["http", "unconfirmed", "invalid"] as const) test(`failed ${failure} routing save blocks fresh and later capture until successful save`, async () => {
	const { state, request } = server(); const store = createDictationLanguageStore(request); await store.load();
	const response = deferred<Response>(); state.pending = response.promise;
	const write = store.saveElevenLabsLanguage("jpn"); const capture = assert.rejects(store.getConfiguration(), /Could not save/);
	const dictation = { ...store.getSnapshot().preferences, elevenlabsLanguage: failure === "invalid" ? null : "auto" };
	response.resolve(failure === "http" ? Response.json({}, { status: 500 }) : Response.json({ settings: { ...state.record, dictation }, dictationRouting: resolveDictationRouting(dictation) }));
	assert.equal(await write, false); await capture;
	await store.load(true); await assert.rejects(store.getConfiguration(), /Could not save/);
	state.pending = undefined; assert.equal(await store.saveElevenLabsLanguage("jpn"), true);
	assert.equal((await store.getConfiguration()).engine, "deepgram");
});
test("all independent engine preferences and future configuration survive switching and reload", async () => {
	const { request } = server({ version: 1, dictation: { engine: "openai", language: "en-GB", groqLanguage: "fr", customBaseUrl: "http://localhost:8000/v1", customModel: "whisper", groqModel: "whisper-large-v3" } });
	const store = createDictationLanguageStore(request); await store.load();
	assert.equal((await store.getConfiguration()).language, "en");
	await store.saveBatchLanguage("openai", "pl"); await store.saveEngine("elevenlabs"); await store.saveElevenLabsLanguage("zho");
	await store.saveEngine("deepgram"); assert.equal((await store.getConfiguration()).language, "en-GB");
	await store.saveEngine("openai"); const reload = createDictationLanguageStore(request);
	assert.equal((await reload.getConfiguration()).language, "pl");
	assert.equal(reload.getSnapshot().preferences.elevenlabsLanguage, "zho");
	assert.equal(reload.getSnapshot().preferences.groqLanguage, "fr"); assert.equal(reload.getSnapshot().preferences.customLanguage, "multi");
	assert.equal(reload.getSnapshot().preferences.customModel, "whisper"); assert.equal(reload.getSnapshot().preferences.groqModel, "whisper-large-v3");
});
test("fresh, conflicting, malformed and unavailable choices block capture without fallback; explicit selection resolves conflicts", async () => {
	for (const dictation of [undefined, { provider: "deepgram", engine: "openai" }, { engine: "bad" }, { engine: "groq" }, { engine: "parakeet" }, { engine: "custom" }]) {
		const { request } = server({ version: 1, dictation } as UserSettings); const store = createDictationLanguageStore(request);
		await assert.rejects(store.getConfiguration());
		assert.equal(await store.saveEngine("openai"), true); assert.equal((await store.getConfiguration()).engine, "openai");
	}
});
test("cross-window settings changes are observed without a window signal and an acquired snapshot stays immutable", async () => {
	const { state, request } = server(); const store = createDictationLanguageStore(request);
	const original = await store.getConfiguration();
	state.record = { version: 1, dictation: { engine: "openai", openaiLanguage: "fr" } };
	const next = await store.getConfiguration(); assert.equal(next.engine, "openai"); assert.equal(next.language, "fr");
	assert.equal(original.engine, "deepgram"); assert.equal(original.language, "en-GB"); assert.ok(Object.isFrozen(original));
});

test("malformed raw remains blocked until explicit confirmed repair; valid languages and unknown setup survive failed and successful repair writes", async () => {
	const { state, request } = server({ version: 1, dictation: { engine: "broken", provider: "elevenlabs", language: null, elevenlabsLanguage: "zho", openaiLanguage: "fr", groqLanguage: 7, customLanguage: "pl", groqModel: "bad", futureSetup: { keep: true } } } as unknown as UserSettings);
	const store = createDictationLanguageStore(request);
	await assert.rejects(store.getConfiguration()); assert.equal(state.record!.dictation!.language, null);
	state.failWrite = true; assert.equal(await store.saveEngine("openai"), false);
	await assert.rejects(store.getConfiguration(), /Could not save/); assert.equal(state.record!.dictation!.engine, "broken");
	state.failWrite = false; assert.equal(await store.saveEngine("openai"), true);
	const repaired = state.record!.dictation!; assert.equal(repaired.provider, undefined); assert.equal(repaired.language, "en"); assert.equal(repaired.elevenlabsLanguage, "zho"); assert.equal(repaired.openaiLanguage, "fr"); assert.equal(repaired.groqLanguage, "multi"); assert.equal(repaired.customLanguage, "pl");
	assert.deepEqual((repaired as Record<string, unknown>).futureSetup, { keep: true });
	assert.equal((await store.getConfiguration()).language, "fr");
});

test("malformed server confirmation cannot authorize capture using apparently valid raw settings", async () => {
	const store = createDictationLanguageStore(async () => Response.json({ settings: { version: 1, dictation: { engine: "openai" } }, dictationRouting: { preferences: { engine: "openai" }, configuration: { engine: "openai", language: "invalid" }, error: null } }));
	await assert.rejects(store.getConfiguration(), /Could not load/);
});

test("Groq confirms its own credential and custom setup admits optional-key servers without borrowing credentials", async () => {
 const { state, request } = server({ version: 1, dictation: { engine: "groq", groqLanguage: "fr" } });
 let keys = [{ id: "OPENAI_API_KEY", present: true }];
 const store = createDictationLanguageStore((url, init) => url === "/api/keys" ? Promise.resolve(Response.json({ keys })) : request(url, init));
 await assert.rejects(store.getConfiguration(), /Groq key/);
 keys = [{ id: "GROQ_API_KEY", present: true }];
 const groq = await store.getConfiguration(); assert.equal(groq.engine, "groq"); assert.equal(groq.language, "fr"); assert.equal(groq.groqModel, "whisper-large-v3-turbo");
 assert.equal(await store.saveGroqModel("whisper-large-v3"), true);
 assert.equal((await store.getConfiguration()).groqModel, "whisper-large-v3");
 state.record = { version: 1, dictation: { engine: "custom" } };
 await assert.rejects(store.getConfiguration(), /server URL and model/);
 assert.equal(await store.saveCustomEndpoint("http://localhost:8000/v1", "my-model"), true);
 const custom = await store.getConfiguration(); assert.equal(custom.engine, "custom"); assert.equal(custom.customModel, "my-model"); assert.equal(custom.language, "multi");
 const reload = createDictationLanguageStore(request); assert.equal((await reload.getConfiguration()).customBaseUrl, "http://localhost:8000/v1");
 assert.ok(Object.isFrozen(custom));
});

for (const failWrite of [false, true]) test(`a Groq configuration save racing credential readiness cannot authorize the older capture: failure=${failWrite}`, async () => {
 const { state, request } = server({ version: 1, dictation: { engine: "groq" } });
 const keys = deferred<Response>(); let checking = false;
 const store = createDictationLanguageStore((url, init) => {
  if (url === "/api/keys") { checking = true; return keys.promise.then(response => response.clone()); }
  return request(url, init);
 });
 const capture = store.getConfiguration(); const failed = failWrite ? assert.rejects(capture, /Could not save/) : undefined;
 while (!checking) await new Promise(resolve => setTimeout(resolve, 0));
 state.failWrite = failWrite;
 assert.equal(await store.saveGroqModel("whisper-large-v3"), !failWrite);
 keys.resolve(Response.json({ keys: [{ id: "GROQ_API_KEY", present: true }] }));
 if (failWrite) await failed;
 else { assert.equal((await capture).groqModel, "whisper-large-v3"); assert.ok(Object.isFrozen(await capture)); }
});

test("Groq readiness refuses malformed credential confirmation instead of treating a truthy value as a saved key", async () => {
 const { request } = server({ version: 1, dictation: { engine: "groq" } });
 const store = createDictationLanguageStore((url, init) => url === "/api/keys" ? Promise.resolve(Response.json({ keys: [{ id: "GROQ_API_KEY", present: "unconfirmed" }] })) : request(url, init));
 await assert.rejects(store.getConfiguration(), /Groq key/);
});

test("Parakeet capture freshly requires a downloaded host model without downloading automatically", async () => {
 const { request } = server({ version: 1, dictation: { engine: "parakeet", language: "fr" } });
 let ready = false; let checks = 0;
 const store = createDictationLanguageStore(async (url, init) => {
  if (url === "/api/stt/local") { assert.equal(init?.cache, "no-store"); checks++; return Response.json({ model: { state: ready ? "ready" : "missing" } }); }
  return request(url, init);
 });
 await assert.rejects(store.getConfiguration(), /Download.*Parakeet/);
 ready = true; assert.equal((await store.getConfiguration()).language, "multi");
 ready = false; await assert.rejects(store.getConfiguration(), /Download.*Parakeet/);
 assert.equal(checks, 3);
});
