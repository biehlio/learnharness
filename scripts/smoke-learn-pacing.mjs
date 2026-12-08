/** #17: real-browser pacing, controls, and visible-session lifecycle.
 * Run: node scripts/smoke-learn-pacing.mjs [--out /tmp/evidence]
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
const home = fs.mkdtempSync(path.join(os.tmpdir(), "lh-pacing-home-"));
const outIndex = process.argv.indexOf("--out");
const out = outIndex >= 0 ? path.resolve(process.argv[outIndex + 1]) : fs.mkdtempSync(path.join(os.tmpdir(), "lh-pacing-evidence-"));
fs.mkdirSync(out, { recursive: true });
fs.mkdirSync(path.join(home, "data/chats"), { recursive: true });
fs.writeFileSync(path.join(home, "auth.json"), "{}\n");
fs.writeFileSync(path.join(home, "data/chats/chat_activity_teach.json"), JSON.stringify({
	version: 2, id: "chat_activity_teach", title: "Learn pacing fixture", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z", messages: [],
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
	const page = await browser.newPage();
	page.setDefaultTimeout(15000);
	page.on("pageerror", error => errors.push(error.message));
	await page.setViewport({ width: 1280, height: 900 });
	await page.setRequestInterception(true);
	page.on("request", request => { (new URL(request.url()).origin !== origin ? request.abort() : request.continue()).catch(error => errors.push(String(error))); });
	await page.evaluateOnNewDocument(() => {
		const fetchOriginal = window.fetch.bind(window);
		const model = { provider: "fixture", id: "scripted" }, slot = { model };
		const saved = JSON.parse(localStorage.getItem("pacing-fixture") || '{"messages":[],"inputs":[]}');
		const fx = window.pacingFixture = { ...saved, controller: null, active: false, now: 0, intervals: new Map(), cancelled: [], sequence: 1000000 };
		const nativeClear = window.clearInterval.bind(window);
		const epoch = Date.now();
		Date.now = () => epoch + fx.now;
		window.setInterval = (callback, ms, ...args) => {
			const id = ++fx.sequence;
			fx.intervals.set(id, { callback: () => callback(...args), ms, due: fx.now + ms });
			return id;
		};
		window.clearInterval = id => {
			if (fx.intervals.has(id)) fx.cancelled.push(fx.intervals.get(id).callback);
			fx.intervals.delete(id); nativeClear(id);
		};
		fx.tick = ms => {
			const end = fx.now + ms;
			for (;;) {
				const due = [...fx.intervals.values()].sort((a, b) => a.due - b.due)[0];
				if (!due || due.due > end) break;
				fx.now = due.due; due.due += due.ms; due.callback();
			}
			fx.now = end;
		};
		fx.fireCancelled = () => { for (const callback of fx.cancelled.splice(0)) callback(); };
		const NativeEventSource = window.EventSource;
		const sources = new Set();
		window.EventSource = class extends EventTarget {
			constructor(url, options) {
				super();
				if (new URL(url, location.href).pathname !== "/api/events") return new NativeEventSource(url, options);
				sources.add(this);
				setTimeout(() => this.onopen?.(new Event("open")), 0);
			}
			close() { sources.delete(this); }
		};
		fx.notify = (name, payload) => { for (const source of sources) source.dispatchEvent(new MessageEvent(name, { data: JSON.stringify(payload) })); };
		fx.save = () => localStorage.setItem("pacing-fixture", JSON.stringify({ messages: fx.messages, inputs: fx.inputs }));
		fx.emit = event => fx.controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
		fx.finish = (outcome = "continue") => {
			const id = `response-${fx.inputs.length}`, callId = `outcome-${fx.inputs.length}`;
			const message = { role: "assistant", id, content: [{ type: "text", text: `Scripted teaching step ${fx.inputs.length}.` }, { type: "toolCall", id: callId, name: "response_outcome", arguments: { outcome } }], api: "faux", provider: "faux", model: "faux-1", usage: { input: 0, output: 0, totalTokens: 0, cacheRead: 0, cacheWrite: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "toolUse", timestamp: Date.now() };
			const result = { id: `result-${fx.inputs.length}`, role: "toolResult", toolCallId: callId, toolName: "response_outcome", content: [], details: { outcome }, isError: false, timestamp: Date.now() };
			fx.messages.push(message, result); fx.active = false; fx.save();
			fx.notify("turn-settled", { chatId: "chat_activity_teach" });
			fx.notify("record-changed", { chatId: "chat_activity_teach" });
			fx.emit({ type: "message_start", message }); fx.emit({ type: "message_end", message }); fx.emit({ type: "message_end", message: result });
			fx.controller.enqueue(new TextEncoder().encode("data: [DONE]\n\n")); fx.controller.close(); fx.controller = null;
		};
		window.fetch = async (input, init) => {
			const url = new URL(String(input), location.href);
			if (url.pathname === "/api/models") return Response.json({ models: [{ ...model, name: "Scripted", input: ["text"], supportedLevels: ["off"], cost: null, contextWindow: 8192, maxTokens: 1024 }], providers: [{ id: "fixture", keyPresent: true }], defaults: { model }, slots: { strong: slot, cheap: slot, vision: slot }, rolePins: {} });
			if (url.pathname === "/api/chat") {
				const event = JSON.parse(init.body).input;
				if (fx.active) throw new Error("Duplicate in-flight input");
				fx.inputs.push(event); fx.active = true;
				fx.messages.push(event.type === "text" ? { id: `user-${fx.inputs.length}`, role: "user", content: event.text, timestamp: Date.now() } : { id: `input-${fx.inputs.length}`, role: "custom", customType: "learn-continue", content: "Continue", display: false, details: { responseId: event.responseId }, timestamp: Date.now() });
				fx.save(); fx.notify("turn-started", { chatId: "chat_activity_teach" }); return Response.json({ ok: true });
			}
			if (url.pathname === "/api/chats/chat_activity_teach") return Response.json({ messages: fx.messages, turns: [] });
			if (url.pathname === "/api/chats/chat_activity_teach/stream") return new Response(new ReadableStream({ start(controller) { fx.controller = controller; fx.emit({ type: "agent_start" }); fx.emit({ type: "turn_start" }); } }));
			if (url.pathname === "/api/activity/abort") throw new Error("Pacing must not cancel server work");
			return fetchOriginal(input, init);
		};
	});
	const chatUrl = `${origin}/chat/chat_activity_teach`;
	await page.goto(chatUrl, { waitUntil: "domcontentloaded", timeout: 120000 });
	await page.waitForSelector('[data-testid="composer"] [data-file-path-input]');
	await page.waitForFunction(() => !document.querySelector('[data-testid="setup-cta"], [data-testid="setup-cta-keys"]'));
	const count = () => page.evaluate(() => window.pacingFixture.inputs.length);
	const tick = async ms => { await page.evaluate(ms => window.pacingFixture.tick(ms), ms); await page.evaluate(() => document.visibilityState === "hidden" ? undefined : new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))); };
	const waitText = text => page.waitForFunction(text => document.querySelector("[data-attachment-composer]")?.previousElementSibling?.textContent.toLowerCase().includes(text.toLowerCase()), {}, text);
	const clickControl = async text => {
		const handle = await page.evaluateHandle(text => [...document.querySelector("[data-attachment-composer]").previousElementSibling.querySelectorAll("button")].find(button => button.textContent.trim() === text), text);
		const button = handle.asElement();
		assert.ok(button, `Missing ${text}`);
		await button.click(); await handle.dispose();
	};
	async function observe(label, text) {
		await waitText(text);
		const observation = await page.evaluate(() => {
			const shell = document.querySelector("[data-attachment-composer]"), row = shell.previousElementSibling;
			const status = row.querySelector('[role="status"]'), rect = status.getBoundingClientRect();
			const controls = [...row.querySelectorAll("button")].map(button => ({ text: button.textContent.trim(), visible: button.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }), pointerEvents: getComputedStyle(button).pointerEvents }));
			return { text: status.textContent, visible: status.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }), aboveComposer: row.getBoundingClientRect().bottom <= shell.getBoundingClientRect().top, inViewport: rect.top >= 0 && rect.bottom <= innerHeight, controls, posts: window.pacingFixture.inputs.length };
		});
		assert.ok(observation.visible && observation.aboveComposer && observation.inViewport, JSON.stringify(observation));
		assert.ok(observation.controls.every(control => control.visible && control.pointerEvents !== "none"), "controls must be interactive");
		results.push({ label, ...observation });
		await page.screenshot({ path: path.join(out, `${label}.png`) });
	}
	async function finish(outcome = "continue") {
		await page.waitForFunction(() => !!window.pacingFixture.controller);
		await page.evaluate(value => window.pacingFixture.finish(value), outcome);
		if (outcome === "continue") await waitText("Continuing in 15s");
		else await page.waitForFunction(() => !document.querySelector('[data-dock-viewport] [role="status"][aria-label="Thinking"]'));
		await persist();
	}
	async function persist() {
		const messages = await page.evaluate(() => window.pacingFixture.messages);
		fs.writeFileSync(path.join(home, "data/chats/chat_activity_teach.json"), JSON.stringify({ version: 2, id: "chat_activity_teach", title: "Pacing fixture", messages, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" }));
	}
	await page.type('[data-testid="composer"] [data-file-path-input]', "Explain planet order");
	await page.click('[data-testid="composer"] button[aria-label="Send"]');
	await page.waitForFunction(() => window.pacingFixture.inputs.length === 1 && !!window.pacingFixture.controller);
	await observe("working", "Thinking");
	await tick(30_000); assert.equal(await count(), 1);
	await finish(); await observe("countdown-15", "Continuing in 15s");
	await tick(14_000); await observe("countdown-1", "Continuing in 1s"); assert.equal(await count(), 1);
	await tick(1000); await page.waitForFunction(() => window.pacingFixture.inputs.length === 2);
	await observe("working-after-expiry", "Thinking"); await finish(); await observe("repeated-countdown", "Continuing in 15s");
	await clickControl("Pause"); await observe("paused", "Paused"); await tick(60_000);
	await page.evaluate(() => window.pacingFixture.fireCancelled()); assert.equal(await count(), 2);
	await clickControl("Continue"); await finish(); assert.equal(await count(), 3);
	await page.type('[data-testid="composer"] [data-file-path-input]', "My draft");
	await observe("typing-paused", "Paused");
	await page.$eval('[data-testid="composer"] [data-file-path-input]', editor => { editor.replaceChildren(); editor.dispatchEvent(new Event("input", { bubbles: true })); });
	await tick(60_000); await observe("cleared-stays-paused", "Paused"); assert.equal(await count(), 3);
	await clickControl("Continue"); await finish(); assert.equal(await count(), 4);
	const otherTab = await browser.newPage(); await otherTab.bringToFront();
	await page.waitForFunction(() => document.visibilityState === "hidden"); await tick(60_000);
	await page.evaluate(() => window.pacingFixture.fireCancelled()); assert.equal(await count(), 4);
	await page.bringToFront(); await observe("tab-return-paused", "Paused");
	await otherTab.close(); await clickControl("Continue"); await finish(); assert.equal(await count(), 5);
	await persist();
	// Actual Next client navigation unmounts the old Chat in the same window.
	await page.click('a[href="/"]'); await page.waitForFunction(() => location.pathname === "/");
	await tick(60_000); await page.evaluate(() => window.pacingFixture.fireCancelled()); assert.equal(await count(), 5);
	await page.goBack({ waitUntil: "domcontentloaded" }); await observe("navigation-return-paused", "Paused");
	await tick(60_000); assert.equal(await count(), 5);
	await clickControl("Continue"); await finish(); assert.equal(await count(), 6);
	await persist(); await page.reload({ waitUntil: "domcontentloaded" }); await observe("reload-paused", "Paused");
	await tick(60_000); assert.equal(await count(), 6);
	await clickControl("Continue"); await finish("complete"); await tick(60_000); assert.equal(await count(), 7);
	assert.equal(await page.evaluate(() => document.querySelector("[data-attachment-composer]").previousElementSibling?.textContent.includes("Continuing in") ?? false), false);
	await page.type('[data-testid="composer"] [data-file-path-input]', "Follow up"); await page.click('[data-testid="composer"] button[aria-label="Send"]');
	await finish(); await observe("follow-up-reopens", "Continuing in 15s"); assert.equal(await count(), 8);
	// Real pointer hit-testing, not dispatch-only clicks, verifies Continue now.
	const button = await page.evaluateHandle(() => [...document.querySelectorAll("[data-dock-viewport] button")].find(button => button.textContent.trim() === "Continue now"));
	await button.asElement().click(); await tick(15_000); await page.evaluate(() => window.pacingFixture.fireCancelled());
	await finish("await-input"); assert.equal(await count(), 9);
	assert.deepEqual(await page.evaluate(() => window.pacingFixture.inputs.filter(input => input.type === "learn-continue").map(input => input.responseId)), ["response-1", "response-2", "response-3", "response-4", "response-5", "response-6", "response-8"]);
	assert.deepEqual(errors, [], "no browser errors");
	console.log(`PASS: ${results.length} real-browser observations; 9 admitted scripted inputs; visibility, navigation, reload, and cancelled callbacks stay safe. Evidence: ${out}`);
} catch (error) {
	const failedPage = (await browser?.pages())?.at(-1);
	if (failedPage) {
		await failedPage.screenshot({ path: path.join(out, "failure.png") }).catch(() => {});
		fs.writeFileSync(path.join(out, "failure.txt"), await failedPage.evaluate(() => document.body.innerText).catch(() => "unavailable"));
	}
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
