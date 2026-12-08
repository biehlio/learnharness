import { spawn, execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { constants, hostname } from "node:os";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { stopOwnedSmokeServer } from "./lib/owned-smoke-lifetime.mjs";

const lockName = "learnharness-local-validation.lock";

/** A missing/uncertain owner is deliberately NOT an automatically recoverable lease. */
async function acquire(cwd, command, signal) {
	const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
	const lock = join(await realpath(common), lockName);
	const token = randomUUID();
	let reported = false;
	let incompleteSince;
	while (!signal.aborted) {
		try {
			await mkdir(lock);
			await writeFile(join(lock, "owner.json"), JSON.stringify({ token, pid: process.pid, host: hostname(), cwd, command }), { flag: "wx" });
			return async () => {
				const owner = JSON.parse(await readFile(join(lock, "owner.json"), "utf8"));
				if (owner.token !== token) throw new Error(`Validation lock ownership changed: ${lock}`);
				await rm(lock, { recursive: true });
			};
		} catch (error) {
			if (error.code !== "EEXIST") throw error;
		}
		let owner;
		try {
			owner = JSON.parse(await readFile(join(lock, "owner.json"), "utf8"));
		} catch {
			// Another owner may be between mkdir and publishing its metadata.
			incompleteSince ??= performance.now();
			if (performance.now() - incompleteSince < 1000) {
				await delay(100, undefined, { signal });
				continue;
			}
		}
		const recovery = `Validation ownership is uncertain: ${lock}. Inspect owner.json and verify the previous validation and all its descendants have stopped before manually removing this directory. No automatic recovery was attempted.`;
		if (!owner || typeof owner.token !== "string" || owner.host !== hostname() || !Number.isSafeInteger(owner.pid) || owner.pid <= 0 || typeof owner.command !== "string" || typeof owner.cwd !== "string") throw new Error(recovery);
		try { process.kill(owner.pid, 0); }
		catch {
			// The owner may have released and exited since our metadata read.
			let current;
			try { current = JSON.parse(await readFile(join(lock, "owner.json"), "utf8")); }
			catch (error) { if (error.code === "ENOENT") continue; throw new Error(recovery); }
			if (current?.token !== owner.token) continue;
			throw new Error(recovery);
		}
		if (!reported) {
			console.error(`[validation] Waiting for ${owner.command} in ${owner.cwd} (PID ${owner.pid}). Ctrl-C cancels only this waiter.`);
			reported = true;
		}
		await delay(200, undefined, { signal });
	}
	throw new Error("Validation cancelled");
}

async function main() {
	const [command, ...extra] = process.argv.slice(2);
	if (command !== "test" && command !== "typecheck") throw new Error("Expected test or typecheck");
	const cwd = process.cwd();
	const local = process.env.LH_VALIDATION_MODE !== "ci" && (process.platform === "darwin" || process.platform === "linux");
	const require = createRequire(join(cwd, "package.json"));
	const runner = require.resolve(command === "test" ? "tsx/cli" : "typescript/bin/tsc");
	let args;
	if (command === "test") {
		const names = await readdir(join(cwd, "tests"));
		const files = [".test.ts", ".test.tsx"].flatMap(extension => names.filter(name => name.endsWith(extension)).sort().map(name => join("tests", name)));
		args = [runner, "--test", ...(local ? ["--test-concurrency=2"] : []), ...files, ...extra];
	} else args = [runner, "--noEmit", ...extra];

	const controller = new AbortController();
	let cancelledCode;
	const interrupt = () => { cancelledCode = 130; controller.abort(); };
	const terminate = () => { cancelledCode = 143; controller.abort(); };
	process.on("SIGINT", interrupt);
	process.on("SIGTERM", terminate);
	let release;
	let child;
	try {
		if (local) release = await acquire(cwd, command, controller.signal);
		if (controller.signal.aborted) return cancelledCode;
		child = spawn(process.execPath, args, {
			cwd, stdio: "inherit", detached: local,
			env: command === "test" ? { ...process.env, NODE_ENV: "test" } : process.env,
		});
		const outcome = new Promise((resolve, reject) => {
			child.once("error", reject);
			child.once("exit", (code, signal) => resolve(code ?? (signal ? 128 + constants.signals[signal] : 1)));
		});
		if (!local) {
			// CI has no local lock/process group; forward signals to the direct runner.
			controller.signal.addEventListener("abort", () => child.kill(cancelledCode === 130 ? "SIGINT" : "SIGTERM"), { once: true });
			return await outcome;
		}
		const cancelled = new Promise(resolve => controller.signal.addEventListener("abort", () => resolve(cancelledCode), { once: true }));
		return await Promise.race([outcome, cancelled]);
	} catch (error) {
		if (controller.signal.aborted) return cancelledCode;
		throw error;
	} finally {
		try {
			// Cleanup must succeed before releasing admission, even after leader exit.
			if (local && child?.pid) await stopOwnedSmokeServer(child);
			if (release) await release();
		} finally {
			process.removeListener("SIGINT", interrupt);
			process.removeListener("SIGTERM", terminate);
		}
	}
}

// Keep failures visible and nonzero; never unlock from a generic process-exit hook.
if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
	main().then(code => { process.exitCode = code; }).catch(error => {
		console.error(`[validation] ${error.message}`);
		process.exitCode = 1;
	});
}
