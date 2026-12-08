import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, describe, it } from "node:test";

const originalFetch = globalThis.fetch;
const originalAuthFile = process.env.LH_AUTH_FILE;
const originalDataDir = process.env.LH_DATA_DIR;
const originalDeepgramKey = process.env.DEEPGRAM_API_KEY;
const originalElevenLabsKey = process.env.ELEVENLABS_API_KEY;
const originalIgnoreEnvKeys = process.env.LH_IGNORE_ENV_KEYS;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lh-stt-token-"));
const authFile = path.join(tmpDir, "auth.json");
fs.writeFileSync(authFile, "{}");

process.env.LH_AUTH_FILE = authFile;
process.env.LH_DATA_DIR = path.join(tmpDir, "data");
delete process.env.DEEPGRAM_API_KEY;
delete process.env.ELEVENLABS_API_KEY;
delete process.env.LH_IGNORE_ENV_KEYS;

const { GET } = await import("../app/api/stt/token/route.ts");

function restoreEnvVar(name: "LH_AUTH_FILE" | "LH_DATA_DIR" | "ELEVENLABS_API_KEY" | "DEEPGRAM_API_KEY" | "LH_IGNORE_ENV_KEYS", value: string | undefined) {
	if (value === undefined) delete process.env[name];
	else process.env[name] = value;
}

afterEach(() => {
	globalThis.fetch = originalFetch;
	delete process.env.DEEPGRAM_API_KEY;
	delete process.env.ELEVENLABS_API_KEY;
	delete process.env.LH_IGNORE_ENV_KEYS;
	fs.writeFileSync(authFile, "{}");
});

after(() => {
	globalThis.fetch = originalFetch;
	restoreEnvVar("LH_AUTH_FILE", originalAuthFile);
	restoreEnvVar("LH_DATA_DIR", originalDataDir);
	restoreEnvVar("DEEPGRAM_API_KEY", originalDeepgramKey);
	restoreEnvVar("ELEVENLABS_API_KEY", originalElevenLabsKey);
	restoreEnvVar("LH_IGNORE_ENV_KEYS", originalIgnoreEnvKeys);
	fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("GET /api/stt/token", () => {
	it("returns 503 when DEEPGRAM_API_KEY is missing", async () => {
		let fetchCalled = false;
		globalThis.fetch = (async () => {
			fetchCalled = true;
			return Response.json({ access_token: "unexpected" });
		}) as typeof fetch;

		const res = await GET();
		const body = (await res.json()) as { message?: string };

		assert.equal(res.status, 503);
		assert.equal(fetchCalled, false);
		assert.match(body.message ?? "", /No DEEPGRAM_API_KEY/);
	});

	it("returns 502 with actionable Member-role guidance on upstream 403 JSON (no raw JSON dump)", async () => {
		process.env.DEEPGRAM_API_KEY = "dg-test-key-without-member-role";
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ err_code: "FORBIDDEN", err_msg: "Insufficient permissions." }), {
				status: 403,
				headers: { "content-type": "application/json" },
			})) as typeof fetch;

		const res = await GET();
		const body = (await res.json()) as { message?: string };

		assert.equal(res.status, 502);
		assert.ok(body.message);
		assert.match(body.message, /403 Forbidden/);
		assert.match(body.message, /check that your API key has the Member role/i);
		assert.match(body.message, /Deepgram console/i);
		assert.doesNotMatch(body.message, /"err_code"|\{/);
	});

	it("returns 502 with actionable Member-role guidance on upstream 403 plain text", async () => {
		process.env.DEEPGRAM_API_KEY = "dg-test-key-without-member-role";
		globalThis.fetch = (async () =>
			new Response("Forbidden: insufficient role", {
				status: 403,
				headers: { "content-type": "text/plain" },
			})) as typeof fetch;

		const res = await GET();
		const body = (await res.json()) as { message?: string };

		assert.equal(res.status, 502);
		assert.ok(body.message);
		assert.match(body.message, /403 Forbidden/);
		assert.match(body.message, /check that your API key has the Member role/i);
		assert.match(body.message, /Deepgram console/i);
		assert.doesNotMatch(body.message, /\{/);
	});

	it("keeps 403 guidance concise even for verbose upstream diagnostics", async () => {
		process.env.DEEPGRAM_API_KEY = "dg-test-key-without-member-role";
		globalThis.fetch = (async () => new Response(JSON.stringify({
			err_code: "verbose-code".repeat(100),
			err_msg: "verbose-message".repeat(100),
		}), { status: 403 })) as typeof fetch;

		const res = await GET();
		const body = (await res.json()) as { message?: string };

		assert.equal(res.status, 502);
		assert.ok(body.message);
		assert.match(body.message, /check that your API key has the Member role/i);
		assert.ok(body.message.length <= 200);
		assert.doesNotMatch(body.message, /verbose-code|verbose-message/);
	});

	it("returns 502 with actionable Settings → Providers → Dictation guidance on upstream 401", async () => {
		process.env.DEEPGRAM_API_KEY = "dg-test-revoked-key";
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ err_code: "INVALID_AUTH", err_msg: "Invalid credentials." }), {
				status: 401,
				headers: { "content-type": "application/json" },
			})) as typeof fetch;

		const res = await GET();
		const body = (await res.json()) as { message?: string };

		assert.equal(res.status, 502);
		assert.ok(body.message);
		assert.match(body.message, /401/);
		assert.match(body.message, /replace it if invalid or revoked/i);
		assert.match(body.message, /Settings → Providers → Dictation/);
		assert.doesNotMatch(body.message, /"err_code"|\{/);
	});

	it("preserves bounded raw error detail for other non-OK statuses such as 500", async () => {
		process.env.DEEPGRAM_API_KEY = "dg-test-key-0123456789";
		globalThis.fetch = (async () =>
			new Response("upstream exploded".repeat(20), {
				status: 500,
				headers: { "content-type": "text/plain" },
			})) as typeof fetch;

		const res = await GET();
		const body = (await res.json()) as { message?: string };

		assert.equal(res.status, 502);
		assert.equal(body.message, `Deepgram token grant failed (500): ${"upstream exploded".repeat(20).slice(0, 200)}`);
	});

	it("returns 502 when upstream 200 omits access_token", async () => {
		process.env.DEEPGRAM_API_KEY = "dg-test-key-0123456789";
		globalThis.fetch = (async () => Response.json({})) as typeof fetch;

		const res = await GET();
		const body = (await res.json()) as { message?: string };

		assert.equal(res.status, 502);
		assert.equal(body.message, "Deepgram grant returned no token");
	});

	it("returns 502 when fetch throws a network error", async () => {
		process.env.DEEPGRAM_API_KEY = "dg-test-key-0123456789";
		globalThis.fetch = (async () => {
			throw new Error("network down");
		}) as typeof fetch;

		const res = await GET();
		const body = (await res.json()) as { message?: string };

		assert.equal(res.status, 502);
		assert.equal(body.message, "Deepgram unreachable");
	});

	it("returns 200 with token when upstream 200 includes access_token", async () => {
		process.env.DEEPGRAM_API_KEY = "dg-test-key-0123456789";
		let capturedUrl = "";
		let capturedInit: RequestInit | undefined;
		globalThis.fetch = (async (input, init) => {
			capturedUrl = String(input);
			capturedInit = init;
			return Response.json({ access_token: "short-lived-token" });
		}) as typeof fetch;

		const res = await GET();
		const body = (await res.json()) as { token?: string };

		assert.equal(res.status, 200);
		assert.equal(body.token, "short-lived-token");
		assert.equal(capturedUrl, "https://api.deepgram.com/v1/auth/grant");
		assert.equal(capturedInit?.method, "POST");
		assert.equal((capturedInit?.headers as Record<string, string>)?.Authorization, "Token dg-test-key-0123456789");
		assert.equal(capturedInit?.body, JSON.stringify({ ttl_seconds: 300 }));
	});
});

const elevenRequest = () => new Request("http://localhost/api/stt/token?provider=elevenlabs");
it("ElevenLabs mints only a single-use realtime token with the server-held key", async () => {
	process.env.ELEVENLABS_API_KEY = "synthetic-elevenlabs-server-key";
	globalThis.fetch = async (url, init) => {
		assert.equal(String(url), "https://api.elevenlabs.io/v1/single-use-token/realtime_scribe");
		assert.equal(init?.method, "POST");
		assert.equal(new Headers(init?.headers).get("xi-api-key"), "synthetic-elevenlabs-server-key");
		return Response.json({ token: "synthetic-single-use-token", api_key: "must-not-reach-browser" });
	};
	const response = await GET(elevenRequest());
	assert.equal(response.status, 200);
	assert.deepEqual(await response.json(), { token: "synthetic-single-use-token" });
	assert.equal(response.headers.get("cache-control"), "no-store");
});

it("ElevenLabs missing credentials never use the configured Deepgram key", async () => {
	process.env.DEEPGRAM_API_KEY = "synthetic-configured-deepgram-key";
	globalThis.fetch = async () => { assert.fail("no upstream request without selected provider key"); };
	const response = await GET(elevenRequest());
	assert.equal(response.status, 503);
	assert.match((await response.json()).message, /ELEVENLABS_API_KEY/);
});
for (const status of [401, 403, 429, 500]) it(`ElevenLabs upstream ${status} identifies provider without leaking upstream content`, async () => {
	process.env.ELEVENLABS_API_KEY = "synthetic-elevenlabs-server-key";
	globalThis.fetch = async () => new Response("private-upstream-content", { status });
	const response = await GET(elevenRequest());
	assert.equal(response.status, 502);
	const body = await response.json();
	assert.match(body.message, /ElevenLabs/);
	assert.doesNotMatch(body.message, /private-upstream-content/);
	if (status === 401 || status === 403) assert.match(body.message, /Settings → Providers → Dictation/);
});
it("ElevenLabs malformed success and network errors are explicit, and unknown providers never mint", async () => {
	process.env.ELEVENLABS_API_KEY = "synthetic-elevenlabs-server-key";
	globalThis.fetch = async () => Response.json({});
	assert.match((await (await GET(elevenRequest())).json()).message, /ElevenLabs.*no token/);
	globalThis.fetch = async () => { throw new Error("private-network-content"); };
	assert.equal((await (await GET(elevenRequest())).json()).message, "ElevenLabs unreachable");
	globalThis.fetch = async () => { assert.fail("unknown provider must not mint"); };
	assert.equal((await GET(new Request("http://localhost/api/stt/token?provider=other"))).status, 400);
});
