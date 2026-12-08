/** #15: real-browser visibility across controlled response intervals.
 * Run: node scripts/smoke-chat-activity.mjs [--out /tmp/evidence]
 * Starts the normal dev command with disposable HOME/data/auth. Browser
 * transport is scripted; no model calls or learner records are used.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import puppeteer from "puppeteer-core";

const root = path.resolve(import.meta.dirname, "..");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "lh-activity-home-"));
const outIndex = process.argv.indexOf("--out");
const out = outIndex >= 0 ? path.resolve(process.argv[outIndex + 1]) : fs.mkdtempSync(path.join(os.tmpdir(), "lh-activity-evidence-"));
fs.mkdirSync(out, { recursive: true });
fs.mkdirSync(path.join(home, "data/chats"), { recursive: true });
fs.writeFileSync(path.join(home, "auth.json"), "{}\n");
for (const kind of ["teach", "practice"]) fs.writeFileSync(path.join(home, `data/chats/chat_activity_${kind}.json`), JSON.stringify({
	version: 2, id: `chat_activity_${kind}`, title: `Activity ${kind}`, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", messages: [], ...(kind === "practice" ? { kind } : {}),
}));
// Same offline font fixture as smoke-opening-prompt: no Google downloads.
const require = createRequire(import.meta.url);
const { getFontAxes } = require("next/dist/compiled/@next/font/dist/google/get-font-axes.js");
const { getGoogleFontsUrl } = require("next/dist/compiled/@next/font/dist/google/get-google-fonts-url.js");
fs.writeFileSync(path.join(home, "fonts.cjs"), `module.exports = ${JSON.stringify(Object.fromEntries(["JetBrains Mono", "Source Sans 3"].map(family => [
	getGoogleFontsUrl(family, getFontAxes(family, ["variable"], ["normal"]), "swap"),
	`@font-face { font-family: '${family}'; src: local('Arial'); font-weight: 100 900; }`,
])))};\n`);
const listener = net.createServer();
listener.listen(0, "127.0.0.1");
await once(listener, "listening");
const port = listener.address().port;
await new Promise(resolve => listener.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const env = { PATH: process.env.PATH, HOME: home, TMPDIR: home, NODE_ENV: "development", LH_DATA_DIR: path.join(home, "data"), LH_AUTH_FILE: path.join(home, "auth.json"), LH_IGNORE_ENV_KEYS: "1", NEXT_TELEMETRY_DISABLED: "1", NEXT_FONT_GOOGLE_MOCKED_RESPONSES: path.join(home, "fonts.cjs") };
const server = spawn("npm", ["run", "dev", "--", "--port", String(port), "-H", "127.0.0.1"], { cwd: root, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
let logs = "";
const capture = data => { logs = (logs + data).slice(-24000); };
server.stdout.on("data", capture); server.stderr.on("data", capture);
let browser;
const results = [];
const errors = [];
try {
	await new Promise((resolve, reject) => {
		const deadline = setTimeout(() => reject(new Error("app startup timed out")), 90000);
		const ready = () => { if (logs.includes("Ready in")) { clearTimeout(deadline); server.stdout.off("data", ready); resolve(); } };
		server.stdout.on("data", ready);
		server.once("exit", code => { clearTimeout(deadline); reject(new Error(`app exited ${code}`)); });
		ready();
	});
	browser = await puppeteer.launch({ executablePath: process.env.LH_TEST_CHROME || process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true, userDataDir: path.join(home, "browser"), env, args: ["--disable-background-networking", "--disable-sync", "--no-first-run"] });
	for (const kind of ["teach", "practice"]) {
		const page = await browser.newPage();
		page.setDefaultTimeout(15000);
		page.on("pageerror", error => errors.push(error.message));
		await page.setViewport({ width: 1280, height: 900 });
		await page.setRequestInterception(true);
		page.on("request", request => {
			const url = new URL(request.url());
			const action = url.origin !== origin ? request.abort() : request.continue();
			action.catch(error => errors.push(String(error)));
		});
		await page.evaluateOnNewDocument(kind => {
			const fetchOriginal = window.fetch.bind(window);
			const model = { provider: "fixture", id: "scripted" };
			const slot = { model };
			const fx = window.activityFixture = { posts: 0, messages: [], controller: null, finished: false, reconciling: false };
			const admission = new Promise(resolve => { fx.admit = resolve; });
			const canonical = new Promise(resolve => { fx.reconcile = resolve; });
			fx.emit = event => fx.controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
			window.fetch = async (input, init) => {
				const url = new URL(String(input), location.href);
				if (url.pathname === "/api/models") return Response.json({ models: [{ ...model, name: "Scripted", input: ["text"], supportedLevels: ["off"], cost: null, contextWindow: 8192, maxTokens: 1024 }], providers: [{ id: "fixture", keyPresent: true }], defaults: { model }, slots: { strong: slot, cheap: slot, vision: slot }, rolePins: {} });
				if (url.pathname === "/api/chat") {
					fx.posts++;
					fx.messages = [{ id: "user", role: "user", content: JSON.parse(init.body).input.text, timestamp: 1 }];
					await admission;
					return Response.json({ ok: true });
				}
				if (url.pathname === `/api/chats/chat_activity_${kind}`) {
					if (fx.finished) { fx.reconciling = true; await canonical; }
					return Response.json({ messages: fx.messages, turns: [] });
				}
				if (url.pathname.endsWith("/stream")) return new Response(new ReadableStream({ start(controller) { fx.controller = controller; fx.emit({ type: "agent_start" }); fx.emit({ type: "turn_start" }); } }));
				if (url.pathname === "/api/activity/abort") throw new Error("Unexpected abort");
				return fetchOriginal(input, init);
			};
		}, kind);
		await page.goto(`${origin}/chat/chat_activity_${kind}`, { waitUntil: "domcontentloaded", timeout: 120000 });
		await page.waitForSelector('[data-testid="composer"] [data-file-path-input]');
		await page.waitForFunction(() => !document.querySelector('[data-testid="setup-cta"], [data-testid="setup-cta-keys"]'));
		await page.type('[data-testid="composer"] [data-file-path-input]', "Explain planet order");
		await page.click('[data-testid="composer"] button[aria-label="Send"]');
		await page.waitForFunction(() => window.activityFixture.posts === 1);
		async function visible(interval) {
			const observed = await page.evaluate(() => {
				const shell = document.querySelector("[data-attachment-composer]");
				const row = shell.previousElementSibling;
				const status = row?.querySelector('[role="status"][aria-label="Thinking"]');
				if (!status) return { visible: false };
				const rect = status.getBoundingClientRect();
				const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
				const style = getComputedStyle(status);
				return { visible: status.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }), inViewport: rect.x >= 0 && rect.y >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight, aboveComposer: row.getBoundingClientRect().bottom <= shell.getBoundingClientRect().top, unobscured: status === hit || status.contains(hit), width: rect.width, height: rect.height, color: style.color };
			});
			results.push({ kind, interval, ...observed });
			assert.ok(observed.visible && observed.inViewport && observed.aboveComposer && observed.unobscured && observed.width > 0 && observed.height > 0, `${kind} ${interval}: ${JSON.stringify(observed)}`);
			await page.screenshot({ path: path.join(out, `${kind}-${interval}.png`) });
		}
		await visible("submitted");
		await page.evaluate(() => window.activityFixture.admit());
		await page.waitForFunction(() => !!window.activityFixture.controller);
		await visible("protocol-only");
		const message = { role: "assistant", id: "assistant", content: [], api: "faux", provider: "faux", model: "faux-1", usage: { input: 0, output: 0, totalTokens: 0, cacheRead: 0, cacheWrite: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: 2 };
		async function emit(type) {
			await page.evaluate(event => window.activityFixture.emit(event), { type, message });
			await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
		}
		await emit("message_start"); await visible("silent-generation");
		message.content.push({ type: "text", text: "Mercury is nearest the Sun." });
		await emit("message_update");
		await page.waitForFunction(() => document.body.textContent.includes("Mercury is nearest the Sun."));
		await visible("streaming-prose");
		await visible("text-to-question-gap");
		message.content.push({ type: "toolCall", id: "question", name: kind === "teach" ? "quiz" : "problem", arguments: kind === "teach" ? { question: "Which planet is nearest the Sun?", options: [{ label: "Mercury" }, { label: "Venus" }], correctAnswer: "Mercury", explanation: "Mercury is innermost.", type: "check", nodeId: "planet-order" } : { statement: "Name the nearest planet to the Sun.", mode: "recall", target: ["planet-order"], modelSolution: "Mercury." } });
		message.stopReason = "toolUse";
		await emit("message_update"); await visible("question-preparation");
		await emit("message_end");
		await page.evaluate(message => { const fx = window.activityFixture; fx.messages.push(message); fx.finished = true; fx.controller.enqueue(new TextEncoder().encode("data: [DONE]\n\n")); fx.controller.close(); }, message);
		await page.waitForFunction(() => window.activityFixture.reconciling);
		await visible("reconciliation");
		await page.evaluate(() => window.activityFixture.reconcile());
		await page.waitForFunction(() => !document.querySelector('[data-dock-viewport] [role="status"][aria-label="Thinking"]'));
		assert.equal(await page.evaluate(() => window.activityFixture.posts), 1, "no pacing change");
		results.push({ kind, interval: "settled", activityVisible: false, posts: 1 });
		await page.screenshot({ path: path.join(out, `${kind}-settled.png`) });
		await page.close();
	}
	assert.deepEqual(errors, [], "no browser errors");
	console.log(`PASS: ${results.length} browser observations; Learn and Practice status stays visible above composer until settled. Evidence: ${out}`);
} catch (error) {
	console.error(logs);
	throw error;
} finally {
	fs.writeFileSync(path.join(out, "results.json"), JSON.stringify({ results, errors }, null, 2));
	await browser?.close();
	try { process.kill(-server.pid, "SIGTERM"); } catch { /* already exited */ }
	if (server.exitCode === null && server.signalCode === null) await once(server, "exit");
	fs.writeFileSync(path.join(out, "server.log"), logs);
	fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
