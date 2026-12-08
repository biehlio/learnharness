import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { after, afterEach, test } from "node:test";
import { createDictationLanguageStore } from "../components/dictation-preference.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "dictation-preference-http-"));
process.env.LH_DATA_DIR = root;
process.env.LH_AUTH_FILE = path.join(root, "auth.json");
process.env.LH_IGNORE_ENV_KEYS = "1";
fs.writeFileSync(process.env.LH_AUTH_FILE, "{}");
const { GET } = await import("../app/api/settings/route.ts");
const { PUT } = await import("../app/api/settings/[section]/route.ts");
const { SETTINGS_FILE } = await import("../config.ts");
const server = createServer(async (req, res) => {
	try {
		const chunks = [];
		for await (const chunk of req) chunks.push(chunk);
		const response = req.method === "PUT"
			? await PUT(new Request(`http://localhost${req.url}`, { method: "PUT", body: Buffer.concat(chunks) }), { params: Promise.resolve({ section: "dictation" }) })
			: await GET();
		res.writeHead(response.status, Object.fromEntries(response.headers));
		res.end(Buffer.from(await response.arrayBuffer()));
	} catch { res.writeHead(500); res.end(); }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const address = server.address() as { port: number };
const request: typeof fetch = (url, init) => fetch(`http://127.0.0.1:${address.port}${url}`, init);
after(async () => { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); fs.rmSync(root, { recursive: true, force: true }); });

afterEach(() => { fs.writeFileSync(process.env.LH_AUTH_FILE!, "{}"); });

test("a legacy saved Deepgram key confirms language-only saves without persisting an engine choice", async () => {
	fs.writeFileSync(process.env.LH_AUTH_FILE!, JSON.stringify({ DEEPGRAM_API_KEY: "synthetic-deepgram-key" }));
	fs.writeFileSync(SETTINGS_FILE, JSON.stringify({ version: 1, general: { autoUpdate: false }, dictation: { language: "en", elevenlabsLanguage: "zho", futureSetup: { keep: true } } }));
	try {
		const writes: unknown[] = [];
		const store = createDictationLanguageStore((url, init) => {
			if (init?.method === "PUT") writes.push(JSON.parse(init.body as string));
			return request(url, init);
		});
		await store.load();
		assert.equal(store.getSnapshot().engine, "deepgram", "GET authoritatively preserves the legacy keyed setup");
		assert.equal(await store.save("pl"), true);
		assert.deepEqual(writes, [{ language: "pl" }]);
		assert.equal(store.getSnapshot().engine, "deepgram");
		assert.equal(store.getSnapshot().error, null);
		const persisted = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8"));
		assert.equal(Object.hasOwn(persisted.dictation, "engine"), false);
		assert.equal(Object.hasOwn(persisted.dictation, "provider"), false);
		assert.equal(persisted.dictation.language, "pl");
		assert.equal(persisted.dictation.elevenlabsLanguage, "zho");
		assert.deepEqual(persisted.dictation.futureSetup, { keep: true });
		assert.deepEqual(persisted.general, { autoUpdate: false });
		await store.load(true);
		const config = await store.getConfiguration();
		assert.equal(config.engine, "deepgram");
		assert.equal(config.language, "pl");
		const reloaded = createDictationLanguageStore(request);
		assert.equal((await reloaded.getConfiguration()).engine, "deepgram");
	} finally { fs.writeFileSync(process.env.LH_AUTH_FILE!, "{}"); }
});

test("an unkeyed fresh record stays unselected after a language-only save", async () => {
	fs.writeFileSync(process.env.LH_AUTH_FILE!, "{}");
	fs.rmSync(SETTINGS_FILE, { force: true });
	const store = createDictationLanguageStore(request);
	await store.load();
	assert.equal(store.getSnapshot().engine, null);
	assert.equal(await store.save("pl"), false, "a durable preference alone cannot confirm a route");
	const persisted = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8")).dictation;
	assert.equal(persisted.language, "pl");
	assert.equal(Object.hasOwn(persisted, "engine"), false);
	assert.equal(Object.hasOwn(persisted, "provider"), false);
	const reloaded = createDictationLanguageStore(request);
	await assert.rejects(reloaded.getConfiguration(), /Choose a dictation engine/);
	await store.load(true);
	await assert.rejects(store.getConfiguration(), /Could not save/);
});

test("a cached legacy Deepgram route cannot restore a removed key or overwrite a concurrent explicit choice", async () => {
	for (const change of ["key-removed", "choice-cleared", "elevenlabs"] as const) {
		fs.writeFileSync(process.env.LH_AUTH_FILE!, JSON.stringify({ DEEPGRAM_API_KEY: "synthetic-deepgram-key" }));
		fs.writeFileSync(SETTINGS_FILE, JSON.stringify({ version: 1, dictation: { language: "en", futureSetup: { keep: true } } }));
		try {
			const a = createDictationLanguageStore(request); await a.load();
			assert.equal(a.getSnapshot().engine, "deepgram");
			if (change === "key-removed") fs.writeFileSync(process.env.LH_AUTH_FILE!, "{}");
			else {
				const response = await request("/api/settings/dictation", { method: "PUT", body: JSON.stringify({ engine: change === "choice-cleared" ? null : "elevenlabs" }) });
				assert.equal(response.status, 200);
			}
			assert.equal(await a.save("pl"), change === "elevenlabs", change);
			const persisted = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8")).dictation;
			assert.equal(persisted.language, "pl");
			assert.equal(Object.hasOwn(persisted, "provider"), false);
			assert.deepEqual(persisted.futureSetup, { keep: true });
			if (change === "key-removed") {
				assert.equal(Object.hasOwn(persisted, "engine"), false);
				assert.deepEqual(JSON.parse(fs.readFileSync(process.env.LH_AUTH_FILE!, "utf8")), {});
			} else assert.equal(persisted.engine, change === "choice-cleared" ? null : "elevenlabs");
			const reloaded = createDictationLanguageStore(request);
			if (change === "elevenlabs") {
				assert.equal((await a.getConfiguration()).engine, "elevenlabs");
				assert.equal((await reloaded.getConfiguration()).engine, "elevenlabs");
			} else {
				await a.load(true); await assert.rejects(a.getConfiguration(), /Could not save/);
				await assert.rejects(reloaded.getConfiguration(), /Choose a dictation engine/);
			}
		} finally { fs.writeFileSync(process.env.LH_AUTH_FILE!, "{}"); }
	}
});

test("two independent windows save only requested preferences without reverting the other window's engine or settings", async () => {
	for (const edit of ["language", "elevenlabsLanguage", "batchLanguage", "model", "endpoint"] as const) {
		fs.writeFileSync(SETTINGS_FILE, JSON.stringify({ version: 1, dictation: { engine: "deepgram", language: "en-GB", elevenlabsLanguage: "zho", groqLanguage: "fr", futureSetup: { keep: true } } }));
		const a = createDictationLanguageStore(request);
		const b = createDictationLanguageStore(request);
		await a.load(); await b.load();
		// A newer client can update fields neither window knows how to edit.
		assert.equal((await request("/api/settings/dictation", { method: "PUT", body: JSON.stringify({ futureSetup: { keep: true, revision: 2 } }) })).status, 200);
		assert.equal(await b.saveEngine("elevenlabs"), true);
		assert.equal(await b.saveElevenLabsLanguage("jpn"), true);
		assert.equal(await b.saveBatchLanguage("groq", "pl"), true);
		assert.equal(a.getSnapshot().engine, "deepgram", "window A still has stale display preferences");
		const saved = edit === "language" ? await a.save("de")
			: edit === "elevenlabsLanguage" ? await a.saveElevenLabsLanguage("fra")
			: edit === "batchLanguage" ? await a.saveBatchLanguage("openai", "es")
			: edit === "model" ? await a.saveGroqModel("whisper-large-v3")
			: await a.saveCustomEndpoint("http://localhost:8001/v1", "my-model");
		assert.equal(saved, true, edit);
		assert.equal(a.getSnapshot().engine, "elevenlabs", edit);
		assert.equal((await a.getConfiguration()).engine, "elevenlabs", edit);
		assert.equal((await b.getConfiguration()).engine, "elevenlabs", edit);
		const reloaded = createDictationLanguageStore(request); await reloaded.load();
		const prefs = reloaded.getSnapshot().preferences;
		assert.equal(prefs.engine, "elevenlabs", edit);
		assert.equal(prefs.elevenlabsLanguage, edit === "elevenlabsLanguage" ? "fra" : "jpn", edit);
		assert.equal(prefs.groqLanguage, "pl", edit);
		assert.equal(prefs.language, edit === "language" ? "de" : "en-GB", edit);
		assert.equal(prefs.openaiLanguage, edit === "batchLanguage" ? "es" : "multi", edit);
		if (edit === "model") assert.equal(prefs.groqModel, "whisper-large-v3");
		if (edit === "endpoint") { assert.equal(prefs.customBaseUrl, "http://localhost:8001/v1"); assert.equal(prefs.customModel, "my-model"); }
		assert.deepEqual((prefs as Record<string, unknown>).futureSetup, { keep: true, revision: 2 });
	}
});

test("non-engine saves cannot repair broken raw routing; only a durably confirmed explicit engine choice repairs it", async () => {
	for (const broken of ["{", JSON.stringify({ version: 1, dictation: null }), JSON.stringify({ version: 1, dictation: { engine: "deepgram", provider: "elevenlabs", language: "en-GB", elevenlabsLanguage: "zho", futureSetup: { keep: true } } }), JSON.stringify({ version: 1, dictation: { engine: "broken", language: null, elevenlabsLanguage: "zho", groqLanguage: 7, futureSetup: { keep: true } } })]) {
		fs.writeFileSync(SETTINGS_FILE, JSON.stringify({ version: 1, dictation: { engine: "deepgram", language: "en-GB" } }));
		const a = createDictationLanguageStore(request); await a.load();
		fs.writeFileSync(SETTINGS_FILE, broken);
		for (const save of [() => a.save("pl"), () => a.saveGroqModel("whisper-large-v3"), () => a.saveCustomEndpoint("http://localhost:8001/v1", "model")]) {
			assert.equal(await save(), false);
			assert.equal((await (await request("/api/settings")).json()).dictationRouting.configuration, null);
			await assert.rejects(a.getConfiguration(), /Could not save/);
		}
		assert.equal(await a.saveEngine("elevenlabs"), true);
		assert.equal((await a.getConfiguration()).engine, "elevenlabs");
		const reload = createDictationLanguageStore(request); await reload.load();
		assert.equal(reload.getSnapshot().engine, "elevenlabs");
		if (broken.includes("futureSetup")) {
			assert.equal(reload.getSnapshot().preferences.elevenlabsLanguage, "zho");
			assert.deepEqual((reload.getSnapshot().preferences as Record<string, unknown>).futureSetup, { keep: true });
		}
	}
});

for (const legacy of [false, true]) for (const confirmation of ["missing", "wrong-field", "invalid-routing", "missing-routing", "malformed-routing", "no-configuration", "wrong-configuration", "wrong-preferences", "wrong-engine", "routing-error", "http"] as const) test(`a failed ${confirmation} patch confirmation stays fail-closed even when persistence succeeded: legacy=${legacy}`, async () => {
	fs.writeFileSync(process.env.LH_AUTH_FILE!, JSON.stringify(legacy ? { DEEPGRAM_API_KEY: "synthetic-deepgram-key" } : {}));
	fs.writeFileSync(SETTINGS_FILE, JSON.stringify({ version: 1, dictation: { ...(legacy ? {} : { engine: "deepgram" }), language: "en-GB" } }));
	let failConfirmation = true;
	const a = createDictationLanguageStore(async (url, init) => {
		const response = await request(url, init);
		if (init?.method !== "PUT" || !failConfirmation) return response;
		const body = await response.json();
		if (confirmation === "missing") return Response.json({});
		if (confirmation === "http") return Response.json({}, { status: 500 });
		if (confirmation === "missing-routing") delete body.dictationRouting;
		else if (confirmation === "malformed-routing") body.dictationRouting = { configuration: { engine: "deepgram" }, error: null };
		else if (confirmation === "no-configuration") body.dictationRouting.configuration = null;
		else if (confirmation === "wrong-configuration") body.dictationRouting.configuration.language = "fr";
		else if (confirmation === "wrong-preferences") {
			body.dictationRouting.preferences.language = "fr";
			body.dictationRouting.configuration.language = "fr";
		} else if (confirmation === "wrong-engine") {
			body.dictationRouting.preferences.engine = "elevenlabs";
			body.dictationRouting.configuration.engine = "elevenlabs";
			body.dictationRouting.configuration.language = "multi";
		} else if (confirmation === "routing-error") body.dictationRouting.error = "Routing not confirmed";
		else body.settings.dictation[confirmation === "wrong-field" ? "language" : "engine"] = confirmation === "wrong-field" ? "fr" : "broken";
		return Response.json(body);
	});
	await a.load(); assert.equal(await a.save("pl"), false);
	const b = createDictationLanguageStore(request); await b.load();
	assert.equal(b.getSnapshot().preferences.language, "pl", "the durable write alone is not confirmation for window A");
	await a.load(true); await assert.rejects(a.getConfiguration(), /Could not save/);
	failConfirmation = false;
	assert.equal(await a.save("de"), true);
	assert.equal((await a.getConfiguration()).language, "de");
});
