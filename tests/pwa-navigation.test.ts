import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const worker = readFileSync(new URL("../public/learnharness-sw.js", import.meta.url), "utf8");

function navigate(fetch: (_request: unknown, init: RequestInit) => Promise<Response>) {
	let listener: ((event: unknown) => void) | undefined;
	let deadline: (() => void) | undefined;
	let result: Promise<Response> | undefined;
	runInNewContext(worker, {
		self: { location: { origin: "https://learn.example" }, addEventListener(type: string, fn: typeof listener) { if (type === "fetch") listener = fn; } },
		fetch, Response, URL, AbortController, AbortSignal,
		setTimeout(fn: () => void, delay: number) { assert.equal(delay, 8000); deadline = fn; return 1; },
		clearTimeout() { deadline = undefined; },
	});
	listener!({
		request: { method: "GET", mode: "navigate", url: "https://learn.example/chat/example", signal: new AbortController().signal },
		respondWith(response: Promise<Response>) { result = response; },
	});
	return { result: result!, elapseDeadline: () => deadline?.() };
}

test("an unanswered navigation is aborted and offers Retry after eight seconds", async () => {
	const { result, elapseDeadline } = navigate(async (_request, { signal }) => new Promise((_resolve, reject) => {
		signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
	}));
	elapseDeadline();
	const response = await result;
	assert.equal(response.status, 503);
	assert.equal(response.headers.get("Cache-Control"), "no-store");
	assert.match(await response.text(), /Cannot reach LearnHarness[\s\S]*>Retry</);
});

test("an immediate network failure also offers Retry", async () => {
	const { result } = navigate(async () => { throw new TypeError("Network disconnected"); });
	assert.match(await (await result).text(), />Retry</);
});

test("receiving headers clears the deadline without aborting a streamed page", async () => {
	let signal: AbortSignal | null | undefined;
	const { result, elapseDeadline } = navigate(async (_request, options) => {
		signal = options.signal;
		return new Response("LearnHarness session");
	});
	const response = await result;
	elapseDeadline();
	assert.equal(signal?.aborted, false);
	assert.equal(await response.text(), "LearnHarness session");
});
