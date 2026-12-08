/** Offline native closure gate: no weights, network, microphone or model inference. */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export function verifyLocalSttRuntime(standalone, runtime = process.execPath) {
 for (const name of ["parakeet-model.md", "sherpa-onnx.txt", "onnxruntime.txt", "onnxruntime-third-party.txt"]) {
  const file = path.join(standalone, "licenses", name);
  if (!fs.statSync(file).isFile() || !fs.statSync(file).size) throw new Error(`Missing native dictation notice: ${name}`);
 }
 // Run outside the checkout (source-free mode supplies a copied tree). Loading
 // the real addon catches missing shared libraries without loading any model.
 const code = `
 const assert = require('node:assert/strict');
 const { fork } = require('node:child_process');
 const path = require('node:path');
 const sherpa = require('sherpa-onnx-node');
 assert.equal(typeof sherpa.OfflineRecognizer.createAsync, 'function');
 const child = fork(path.resolve('src/server/local-stt/worker.cjs'), [], {
  execArgv: [], serialization: 'advanced', stdio: ['ignore', 'ignore', 'pipe', 'ipc'], env: process.env,
 });
 let answered = false;
 const deadline = setTimeout(() => { child.kill('SIGKILL'); process.exitCode = 1; }, 10000);
 child.stderr.on('data', data => process.stderr.write(data));
 child.on('error', error => { console.error(error); process.exitCode = 1; });
 child.on('message', message => {
  try { assert.deepEqual(message, { id: 1, text: '' }); answered = true; }
  catch (error) { console.error(error); process.exitCode = 1; }
  child.kill('SIGKILL');
 });
 child.on('close', (code, signal) => { clearTimeout(deadline); if (!answered || (code !== 0 && signal !== 'SIGKILL')) process.exitCode = 1; });
 child.send({ id: 1, type: 'transcribe', dir: 'no-model-installed', pcm: new Uint8Array(32000) });
 `;
 const env = Object.fromEntries(["ELECTRON_RUN_AS_NODE", "PATH", "Path", "SystemRoot", "TMPDIR", "TEMP", "TMP", "HOME", "USERPROFILE"].filter(name => process.env[name] !== undefined).map(name => [name, process.env[name]]));
 const result = spawnSync(runtime, ["-e", code], { cwd: standalone, env: { ...env, ELECTRON_RUN_AS_NODE: "1", NODE_ENV: "production" }, encoding: "utf8", timeout: 20000 });
 if (result.status !== 0) throw new Error(`Native dictation runtime failed: ${result.error?.message ?? (result.stderr || `exit=${result.status}, signal=${result.signal}`)}`);
 console.log("[smoke-local-stt-runtime] native addon/shared libraries, worker IPC/silent clip/shutdown, and notices verified (no model inference)");
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
 const root = process.argv[2] ?? path.resolve(import.meta.dirname, "../.next/standalone");
 verifyLocalSttRuntime(root, process.argv[3] ?? process.execPath);
}
