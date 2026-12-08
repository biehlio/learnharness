import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ChildProcess, ForkOptions } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { test } from "node:test";
import { createLocalTranscriber } from "../src/server/local-stt/runtime.ts";
import { LOCAL_STT_MAX_BYTES } from "../src/core/local-stt.ts";

class FakeWorker extends EventEmitter {
	killed = false;
	message?: { id: number; dir: string; pcm: Uint8Array };
	send(message: typeof this.message, done: (error: Error | null) => void) {
		this.message = message;
		done(null);
	}
	kill() { this.killed = true; return true; }
	close() { this.emit("exit", null, "SIGKILL"); this.emit("close", null, "SIGKILL"); }
	answer(text: string) { this.emit("message", { id: this.message?.id, text }); }
}

function fixture(overrides: Parameters<typeof createLocalTranscriber>[0] = {}) {
	const children: FakeWorker[] = [];
	const transcriber = createLocalTranscriber({ ...overrides, forkImpl(_path, _args, opts: ForkOptions) {
		assert.equal(opts.serialization, "advanced");
		assert.deepEqual(opts.execArgv, []);
		const child = new FakeWorker();
		children.push(child);
		return child as unknown as ChildProcess;
	} });
	function child(index: number) {
		const item = children[index];
		assert.ok(item, `worker ${index} should exist`);
		return item;
	}
	return { children, child, transcriber, clip: new Uint8Array([0, 1]) };
}

const signal = () => new AbortController().signal;
test("worker receives a sanitized environment without provider keys, credential paths, or Node flags", async t => {
 const saved = process.env.OPENAI_API_KEY;
 process.env.OPENAI_API_KEY = "fixture-secret";
 t.after(() => { if (saved === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = saved; });
 const child = new FakeWorker();
 const transcriber = createLocalTranscriber({ forkImpl(_path, _args, options) {
  assert.equal(options.env?.OPENAI_API_KEY, undefined);
  assert.equal(options.env?.LH_AUTH_FILE, undefined);
  assert.equal(options.env?.LH_DESKTOP_API_SECRET, undefined);
  assert.equal(options.env?.NODE_OPTIONS, undefined);
  assert.deepEqual(options.execArgv, []);
  return child as unknown as ChildProcess;
 } });
 const result = transcriber.transcribe("model", new Uint8Array([0, 1]), signal());
 child.answer("safe"); assert.equal(await result, "safe");
 const stop = transcriber.stop(); child.close(); await stop;
});

test("shipped worker preserves signed PCM offsets and sends bounded quiet-point windows to the native recognizer", async t => {
 const root = fs.mkdtempSync(path.join(os.tmpdir(), "lh-native-fixture-"));
 t.after(() => fs.rmSync(root, { recursive: true, force: true }));
 for (const file of ["worker.cjs", "split.cjs"]) fs.copyFileSync(new URL(`../src/server/local-stt/${file}`, import.meta.url), path.join(root, file));
 const native = path.join(root, "node_modules/sherpa-onnx-node"); fs.mkdirSync(native, { recursive: true });
 // Replace only the native library, exercising the shipped child via IPC.
 fs.writeFileSync(path.join(native, "index.js"), `exports.OfflineRecognizer = { async createAsync() { return {
  createStream() { return { acceptWaveform(input) { this.input = input; } }; },
  async decodeAsync() {},
  getResult(stream) { const s = stream.input.samples; return { text: s.length + ':' + [...s.subarray(0,3)].join(',') }; },
 }; } };`);
 const transcriber = createLocalTranscriber({ workerPath: path.join(root, "worker.cjs") });
 try {
  const bytes = new Uint8Array(16_004); const view = new DataView(bytes.buffer, 2, 16_000);
  for (let i = 0; i < 8000; i++) view.setInt16(i * 2, [-32768, 0, 32767][i % 3]!, true);
  assert.equal(await transcriber.transcribe("fixture", bytes.subarray(2, 16_002), signal()), "8000:-1,0,0.999969482421875");
  const samples = new Int16Array(65 * 16000).fill(32767); samples.fill(0, 400_000, 400_320);
  const result = await transcriber.transcribe("fixture", new Uint8Array(samples.buffer), signal());
  const windows = result.split(' ').map(part => Number(part.split(':')[0]));
  assert.equal(windows[0], 400_160, "cut lies inside the 20 ms quiet frame at 25 seconds");
  assert.ok(windows.every(length => length <= 480_000)); assert.equal(windows.reduce((sum, n) => sum + n, 0), 1_040_000);
 } finally { await transcriber.stop(); }
});

test("idle worker shutdown fences the next request until close; old child cannot reject new request", async () => {
	const { children, child, transcriber, clip } = fixture({ idleMs: 1 });
	const first = transcriber.transcribe("model", clip, signal());
	child(0).answer("first");
	assert.equal(await first, "first");
	await delay(10);
	assert.ok(child(0).killed);
	const next = transcriber.transcribe("model", clip, signal());
	assert.equal(children.length, 1);
	child(0).close();
	await delay(0);
	assert.equal(children.length, 2);
	child(0).emit("error", new Error("late callback"));
	child(0).answer("old");
	child(1).answer("next");
	assert.equal(await next, "next");
	const stop = transcriber.stop();
	child(1).close();
	await stop;
});

test("cancel kills only its child; next clip waits for exit, with bounded admission", async () => {
	const { transcriber, children, child, clip } = fixture();
	const abort = new AbortController();
	const first = transcriber.transcribe("model", clip, abort.signal);
	await assert.rejects(transcriber.transcribe("model", clip, signal()), /busy/);
	abort.abort();
	await assert.rejects(first, /cancelled/);
	assert.equal(child(0).killed, true);
	const next = transcriber.transcribe("model", clip, signal());
	assert.equal(children.length, 1);
	child(0).close();
	await delay(0);
	child(1).answer("new");
	assert.equal(await next, "new");
	const stop = transcriber.stop();
	child(1).close();
	await stop;
});

test("timeout bounds a hung worker and removal waits for confirmed death", async () => {
	const { transcriber, child, clip } = fixture({ timeoutMs: 5 });
	const hold = setTimeout(() => {}, 1_000);
	try {
		await assert.rejects(transcriber.transcribe("model", clip, signal()), /timed out/);
		assert.equal(child(0).killed, true);
		let removed = false;
		const stop = transcriber.stop().then(() => { removed = true; });
		await delay(10);
		assert.equal(removed, false);
		await assert.rejects(transcriber.transcribe("model", clip, signal()), /busy/);
		child(0).close();
		await stop;
		assert.equal(removed, true);
	} finally { clearTimeout(hold); }
});

test("spawn failure without exit still releases worker on close", async () => {
	const { transcriber, child, clip } = fixture();
	const first = transcriber.transcribe("model", clip, signal());
	child(0).emit("error", new Error("spawn failed"));
	child(0).emit("close", -1, null);
	await assert.rejects(first, /stopped unexpectedly/);
	const next = transcriber.transcribe("model", clip, signal());
	child(1).answer("success");
	assert.equal(await next, "success");
	const stop = transcriber.stop();
	child(1).close();
	await stop;
});

test("invalid audio never spawns and silence succeeds through real child without a native model", async () => {
	const { transcriber, children } = fixture();
	await assert.rejects(transcriber.transcribe("model", new Uint8Array(1), signal()), /size/);
	await assert.rejects(transcriber.transcribe("model", new Uint8Array(LOCAL_STT_MAX_BYTES + 2), signal()), /size/);
	assert.equal(children.length, 0);
	const real = createLocalTranscriber();
	try { assert.equal(await real.transcribe("not-a-model", new Uint8Array(32_000), signal()), ""); }
	finally { await real.stop(); }
});

test("crash rejects active inference and close is required before admitting a new worker", async () => {
 const { transcriber, children, child, clip } = fixture();
 const first = transcriber.transcribe("model", clip, signal());
 child(0).emit("exit", 1, null); await assert.rejects(first, /stopped unexpectedly/);
 const next = transcriber.transcribe("model", clip, signal()); assert.equal(children.length, 1);
 child(0).emit("close", 1, null); await delay(0);
 child(1).answer("recovered"); assert.equal(await next, "recovered");
 const stop = transcriber.stop(); child(1).close(); await stop;
});

test("failed shutdown times out without spawning over an unconfirmed live child", async () => {
 const { transcriber, children, child, clip } = fixture({ stopTimeoutMs: 5 });
 const hold = setTimeout(() => {}, 1_000);
 try {
  const first = transcriber.transcribe("model", clip, signal()); child(0).answer("done"); await first;
  await assert.rejects(transcriber.stop(), /timeout|timed out/i);
  const abort = new AbortController(); const pending = transcriber.transcribe("model", clip, abort.signal);
  assert.equal(children.length, 1); abort.abort(); await assert.rejects(pending);
  child(0).close(); await transcriber.stop();
 } finally { clearTimeout(hold); }
});
