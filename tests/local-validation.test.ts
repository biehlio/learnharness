import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir, hostname } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { test, type TestContext } from "node:test";

const wrapper = resolve("scripts/local-validation.mjs");
const lockName = "learnharness-local-validation.lock";
const runner = `
import { appendFile, access } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
await appendFile('events', JSON.stringify({pid:process.pid,args:process.argv.slice(2),nodeEnv:process.env.NODE_ENV,npm:process.env.npm_execpath})+'\\n');
console.log('STARTED');
while (true) { try { await access('hold'); } catch { break; } await delay(20); }
`;

async function until(check: () => Promise<boolean>, message: string) {
	const deadline = Date.now() + 5000;
	while (Date.now() < deadline) {
		if (await check()) return;
		await delay(20);
	}
	throw new Error(message);
}

async function fixture(t: TestContext) {
	const root = await mkdtemp(join(tmpdir(), "local-validation-"));
	const children: ChildProcess[] = [];
	const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
	git("init");
	git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "core.hooksPath=/dev/null", "commit", "--allow-empty", "-m", "fixture");
	t.after(async () => {
		for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
		await until(async () => children.every(child => child.exitCode !== null || child.signalCode !== null), "fixture wrappers did not exit");
		await rm(root, { recursive: true, force: true });
	});
	async function prepare(cwd: string) {
		await mkdir(join(cwd, "node_modules/tsx"), { recursive: true });
		await mkdir(join(cwd, "node_modules/typescript/bin"), { recursive: true });
		await mkdir(join(cwd, "tests"), { recursive: true });
		await writeFile(join(cwd, "package.json"), '{"type":"module"}');
		await writeFile(join(cwd, "node_modules/tsx/package.json"), '{"type":"module","exports":{"./cli":"./cli.mjs"}}');
		await writeFile(join(cwd, "node_modules/tsx/cli.mjs"), runner);
		await writeFile(join(cwd, "node_modules/typescript/package.json"), '{"type":"module"}');
		await writeFile(join(cwd, "node_modules/typescript/bin/tsc"), runner);
		await writeFile(join(cwd, "tests/a.test.ts"), "");
		await writeFile(join(cwd, "tests/b.test.tsx"), "");
	}
	await prepare(root);
	function launch(command = "typecheck", cwd = root, ci = false) {
		const env: NodeJS.ProcessEnv = { ...process.env, npm_execpath: "/fixture/npm-cli.js" };
		delete env.LH_VALIDATION_MODE;
		if (ci) env.LH_VALIDATION_MODE = "ci";
		const child = spawn(process.execPath, [wrapper, command], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
		children.push(child);
		let output = "";
		child.stdout.on("data", chunk => { output += String(chunk); });
		child.stderr.on("data", chunk => { output += String(chunk); });
		const exited = new Promise<number | null>((resolve, reject) => {
			child.once("error", reject);
			child.once("exit", resolve);
		});
		return { child, exited, output: () => output };
	}
	return { root, git, prepare, launch, lock: join(root, ".git", lockName) };
}

const options = { skip: process.platform === "win32", timeout: 15000 };

test("local validation caps full suites, preserves npm environment and leaves typechecking configured", options, async t => {
	const f = await fixture(t);
	const suite = f.launch("test");
	assert.equal(await suite.exited, 0, suite.output());
	const compiler = f.launch();
	assert.equal(await compiler.exited, 0, compiler.output());
	const records = (await readFile(join(f.root, "events"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
	assert.deepEqual(records[0].args, ["--test", "--test-concurrency=2", "tests/a.test.ts", "tests/b.test.tsx"]);
	assert.equal(records[0].nodeEnv, "test");
	assert.equal(records[0].npm, "/fixture/npm-cli.js");
	assert.deepEqual(records[1].args, ["--noEmit"]);
	await assert.rejects(readFile(join(f.lock, "owner.json")), { code: "ENOENT" });
});

test("linked worktrees share admission and a cancelled waiter cannot stop the holder", options, async t => {
	const f = await fixture(t);
	const linked = join(f.root, "linked");
	f.git("worktree", "add", "--detach", linked);
	await f.prepare(linked);
	await writeFile(join(f.root, "hold"), "");
	const holder = f.launch();
	await until(async () => holder.output().includes("STARTED"), "holder did not start");
	const waiter = f.launch("test", linked);
	await until(async () => waiter.output().includes("Waiting for typecheck"), "worktree did not wait");
	assert.ok(waiter.output().includes(f.root));
	waiter.child.kill("SIGINT");
	assert.equal(await waiter.exited, 130, waiter.output());
	assert.equal(holder.child.exitCode, null);
	const owner = JSON.parse(await readFile(join(f.lock, "owner.json"), "utf8"));
	assert.equal(owner.pid, holder.child.pid);
	const next = f.launch("test", linked);
	await until(async () => next.output().includes("Waiting"), "second waiter did not wait");
	await rm(join(f.root, "hold"));
	assert.equal(await holder.exited, 0, holder.output());
	assert.equal(await next.exited, 0, next.output());
});

test("cancelling a holder stops its owned runner before releasing admission", options, async t => {
	const f = await fixture(t);
	await writeFile(join(f.root, "hold"), "");
	const holder = f.launch();
	await until(async () => holder.output().includes("STARTED"), "holder did not start");
	const record = JSON.parse((await readFile(join(f.root, "events"), "utf8")).trim());
	holder.child.kill("SIGINT");
	assert.equal(await holder.exited, 130, holder.output());
	assert.throws(() => process.kill(record.pid, 0), { code: "ESRCH" });
	await assert.rejects(readFile(join(f.lock, "owner.json")), { code: "ENOENT" });
});

test("CI bypass neither waits on a local lock nor applies a worker cap", options, async t => {
	const f = await fixture(t);
	await mkdir(f.lock);
	await writeFile(join(f.lock, "owner.json"), "uncertain ownership");
	const run = f.launch("test", f.root, true);
	assert.equal(await run.exited, 0, run.output());
	const record = JSON.parse((await readFile(join(f.root, "events"), "utf8")).trim());
	assert.deepEqual(record.args, ["--test", "tests/a.test.ts", "tests/b.test.tsx"]);
	assert.equal(await readFile(join(f.lock, "owner.json"), "utf8"), "uncertain ownership");
});

test("uncertain abandoned ownership fails closed without removing the lock", options, async t => {
	const f = await fixture(t);
	const previous = f.launch();
	assert.equal(await previous.exited, 0);
	await rm(join(f.root, "events"));
	await mkdir(f.lock);
	const metadata = JSON.stringify({ token: "previous-fixture-owner", pid: previous.child.pid, host: hostname(), command: "test", cwd: f.root });
	await writeFile(join(f.lock, "owner.json"), metadata);
	const run = f.launch();
	assert.equal(await run.exited, 1);
	assert.match(run.output(), /ownership is uncertain/);
	assert.equal(await readFile(join(f.lock, "owner.json"), "utf8"), metadata);
	await assert.rejects(readFile(join(f.root, "events")), { code: "ENOENT" });
});

test("malformed owner metadata and unavailable Git fail closed", options, async t => {
	const f = await fixture(t);
	await mkdir(f.lock);
	await writeFile(join(f.lock, "owner.json"), "broken");
	const malformed = f.launch();
	assert.equal(await malformed.exited, 1);
	assert.match(malformed.output(), /ownership is uncertain/);
	assert.equal(await readFile(join(f.lock, "owner.json"), "utf8"), "broken");
	await rm(join(f.root, ".git"), { recursive: true });
	const noGit = f.launch();
	assert.equal(await noGit.exited, 1);
	await assert.rejects(readFile(join(f.root, "events")), { code: "ENOENT" });
});

test("CI preserves a runner's signal exit status", options, async t => {
	const f = await fixture(t);
	await writeFile(join(f.root, "node_modules/typescript/bin/tsc"), 'process.kill(process.pid, "SIGTERM");');
	const run = f.launch("typecheck", f.root, true);
	assert.equal(await run.exited, 143, run.output());
});

test("runner failure preserves its status and cleans surviving descendants before unlocking", options, async t => {
	const f = await fixture(t);
	const descendant = 'process.on("SIGTERM", () => {}); console.log("READY"); setInterval(() => {}, 1000);';
	await writeFile(join(f.root, "node_modules/typescript/bin/tsc"), `
		import { spawn } from 'node:child_process';
		import { writeFile } from 'node:fs/promises';
		const child = spawn(process.execPath, ['-e', ${JSON.stringify(descendant)}], {stdio:['ignore','pipe','inherit']});
		child.stdout.once('data', async () => { await writeFile('descendant', String(child.pid)); process.exit(7); });
	`);
	const run = f.launch();
	assert.equal(await run.exited, 7, run.output());
	const pid = Number(await readFile(join(f.root, "descendant"), "utf8"));
	assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
	await assert.rejects(readFile(join(f.lock, "owner.json")), { code: "ENOENT" });
});
