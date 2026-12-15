/** Browser scroll regressions against the real dev UI and a keyless loopback fixture.
 * Run: node --test scripts/smoke-session-scroll.mjs (optional CHROME_PATH, LH_SCROLL_SMOKE_PORTS, LH_SCROLL_SMOKE_CASE). */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { lstat, mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createRequire } from "node:module";
import puppeteer from "puppeteer-core";
import { stopOwnedSmokeServer } from "./lib/owned-smoke-lifetime.mjs";

const loopback = "127.0.0.1";
const model = "scroll-fixture";
const firstToken = "Scripted continuation from the scroll fixture.";
const columnSelector = "[data-session-find-root]";
const spacerSelector = '[data-testid="dock-spacer"]';
const latestSelector = 'button[aria-label="Scroll to latest"]';
const composerButton = label => `[data-testid="composer"] button[aria-label="${label}"]`;
const inputSelector = name => `[data-testid="${name}"] [contenteditable=true]`;
const prose = (length) => Array.from({ length }, (_, i) => `${i + 1}. A synthetic paragraph compares a short path in a graph to its vector-space representation. No private records or external inference are used in this fixture.`).join("\n\n");
const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
const user = (id, content) => ({ id, role: "user", content, timestamp: 1 });
const assistant = (id, content, stopReason = "stop") => ({ id, role: "assistant", content, api: "openai-completions", provider: "custom", model, usage, stopReason, timestamp: 2 });
const reply = (id, length) => assistant(id, [{ type: "text", text: prose(length) }]);
const quiz = (extraOptions = 0) => assistant("quiz", [{ type: "toolCall", id: "q1", name: "quiz", arguments: {
	question: "Which part of the example makes sense?", options: [{ label: "Yes", value: "yes" }, { label: "No", value: "no" },
		...Array.from({ length: extraOptions }, (_, i) => ({ label: `Synthetic distractor ${i + 1}`, value: `d${i + 1}` }))], correctAnswer: "yes", explanation: "Yes is correct.",
} }], "toolUse");
const cases = [
	["send", "sending after a tall reply keeps the transcript from jumping up"],
	["resize", "erased-thinking submit stays put and releases spare space on a height-only resize"],
	["short", "erased-thinking submit stays put and a settled short reply leaves no extra space"],
	["stop", "stopping a short reply leaves no extra space"],
	["reading", "settling after a small scroll up preserves the reading position"],
	["ack", "acknowledging a blank-line-padded draft preserves the desktop viewport"],
	["pre-reading", "short reply settlement respects a desktop scroll up before submit"],
];

function loopbackProvider(waitForFinish) {
	return createServer(async (req, res) => {
		if (req.method === "GET" && req.url === "/v1/models") {
			res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ object: "list", data: [{ id: model }] }));
			return;
		}
		if (req.method !== "POST" || req.url !== "/v1/chat/completions" || req.headers.authorization !== "Bearer not-needed") {
			res.writeHead(404).end(); return;
		}
		try {
			const chunks = [];
			for await (const chunk of req) chunks.push(chunk);
			assert.equal(JSON.parse(Buffer.concat(chunks).toString()).model, model);
			res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
			const event = (delta, finish_reason = null) => `data: ${JSON.stringify({ id: "chatcmpl-scroll", object: "chat.completion.chunk", created: 1, model,
				choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
			const { first, finish } = waitForFinish();
			res.write(event({ role: "assistant" }));
			await (first ?? delay(900)); // Keep first prose separate from submit.
			res.write(event({ content: firstToken }));
			await finish; // Keep stream settlement separate from submit and first paint.
			res.end(event({}, "stop") + "data: [DONE]\n\n");
		} catch {
			if (!res.headersSent) res.writeHead(400);
			res.end();
		}
	});
}

function smokePortRange() {
	const setting = process.env.LH_SCROLL_SMOKE_PORTS ?? "3140-3149";
	assert.match(setting, /^\d{1,5}-\d{1,5}$/, "LH_SCROLL_SMOKE_PORTS must be FIRST-LAST");
	const [first, last] = setting.split("-").map(Number);
	assert.ok(first > 0 && last <= 65535 && first < last, "LH_SCROLL_SMOKE_PORTS must include at least two valid ports");
	return [first, last];
}

async function bindSmokePort(server, [first, last]) {
	for (let port = first; port <= last; port++) {
		try { server.listen(port, loopback); await once(server, "listening"); return port; }
		catch (error) { if (error.code !== "EADDRINUSE") throw error; }
	}
	throw new Error(`No free loopback smoke port in ${first}-${last}`);
}

async function request(base, endpoint, method = "GET", body, headers = {}) {
	const response = await fetch(base + endpoint, { method, headers: { origin: base, "content-type": "application/json", ...headers },
		body: body && JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
	const result = await response.json();
	assert.ok(response.ok, `${method} ${endpoint}: ${response.status} ${JSON.stringify(result)}`);
	return [response, result];
}

async function startTrace(page) {
	return page.evaluate(({ columnSelector, spacerSelector, firstToken }) => {
		const column = document.querySelector(columnSelector);
		const content = column.parentElement;
		const scroll = content.parentElement;
		const spacer = content.querySelector(spacerSelector);
		const snapshots = [];
		let frame;
		const record = () => {
			const sample = { top: scroll.scrollTop, total: scroll.scrollHeight, viewport: scroll.clientHeight, reserve: spacer.offsetHeight, natural: column.offsetHeight + spacer.offsetHeight, token: column.textContent.includes(firstToken) };
			if (JSON.stringify(sample) !== JSON.stringify(snapshots.at(-1))) snapshots.push(sample);
		};
		const observer = new ResizeObserver(record);
		observer.observe(content);
		observer.observe(spacer);
		scroll.addEventListener("scroll", record);
		const tick = () => { record(); frame = requestAnimationFrame(tick); };
		tick();
		window.stopScrollSmokeTrace = () => {
			cancelAnimationFrame(frame);
			observer.disconnect();
			scroll.removeEventListener("scroll", record);
			return snapshots;
		};
		return snapshots[0];
	}, { columnSelector, spacerSelector, firstToken });
}

async function waitForBottom(page, requireFollowing = false) {
	await page.waitForFunction((selector, latest, requireFollowing) => {
		const scroll = document.querySelector(selector).parentElement.parentElement;
		return scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop <= 2 && (!requireFollowing || !document.querySelector(latest));
	}, {}, columnSelector, latestSelector, requireFollowing);
}

async function bottom(page, requireFollowing = true) {
	await page.mouse.move(1100, 100);
	await page.mouse.wheel({ deltaY: 50000 });
	await waitForBottom(page, requireFollowing);
}

// The fork intentionally reserves enough tail to show the first reply prose at
// the top. Count that tail as natural height, but not the temporary exit floor.
async function waitForNaturalHeight(page) {
	const dimensions = () => page.evaluate(({ columnSelector, spacerSelector }) => {
		const column = document.querySelector(columnSelector);
		const scroll = column.parentElement.parentElement;
		const natural = column.getBoundingClientRect().height + document.querySelector(spacerSelector).getBoundingClientRect().height;
		return { top: scroll.scrollTop, total: scroll.scrollHeight, viewport: scroll.clientHeight, natural };
	}, { columnSelector, spacerSelector });
	try {
		await page.waitForFunction(({ columnSelector, spacerSelector }) => {
			const column = document.querySelector(columnSelector);
			const scroll = column.parentElement.parentElement;
			const natural = column.getBoundingClientRect().height + document.querySelector(spacerSelector).getBoundingClientRect().height;
			return scroll.scrollHeight <= Math.ceil(Math.max(scroll.clientHeight, natural));
		}, { timeout: 3000 }, { columnSelector, spacerSelector });
	} catch (error) {
		if (error.name !== "TimeoutError") throw error;
		assert.fail(`Unused space remains below the transcript: ${JSON.stringify(await dimensions())}`);
	}
}

test("session scroll during submit (real Chrome)", { timeout: 180_000 }, async t => {
	assert.notEqual(process.platform, "win32", "This smoke uses owned POSIX process groups");
	const only = process.env.LH_SCROLL_SMOKE_CASE;
	assert.ok(!only || cases.some(([name]) => name === only), `Unknown LH_SCROLL_SMOKE_CASE: ${only}`);
	const ports = smokePortRange();
	const root = path.resolve(import.meta.dirname, "..");
	// Next dev loads these even with a stripped child environment. Check the
	// directory entries, not their targets (a dangling symlink also fails).
	for (const name of [".env", ".env.local", ".env.development", ".env.development.local"]) {
		const entry = await lstat(path.join(root, name)).catch(error => {
			if (error.code !== "ENOENT") throw error;
		});
		assert.ok(!entry, `Scroll smoke refuses ${name}; use a dotenv-free checkout`);
	}
	const home = await mkdtemp(path.join(tmpdir(), "lh-session-scroll-"));
	const data = path.join(home, "data");
	await mkdir(path.join(data, "chats"), { recursive: true });
	await mkdir(path.join(home, "tmp"));
	const auth = path.join(home, "auth.json");
	await writeFile(auth, "{}");
	const require = createRequire(import.meta.url);
	const { getFontAxes } = require("next/dist/compiled/@next/font/dist/google/get-font-axes.js");
	const { getGoogleFontsUrl } = require("next/dist/compiled/@next/font/dist/google/get-google-fonts-url.js");
	const fonts = path.join(home, "fonts.cjs");
	await writeFile(fonts, `module.exports=${JSON.stringify(Object.fromEntries(["JetBrains Mono", "Source Sans 3"].map(family => [getGoogleFontsUrl(family, getFontAxes(family, ["variable"], ["normal"]), "swap"), `@font-face{font-family:'${family}';src:local('Arial');font-weight:100 900}`])))};`);
	const childEnv = { PATH: process.env.PATH, HOME: home, TMPDIR: path.join(home, "tmp"), npm_config_cache: path.join(home, "npm"),
		LH_DATA_DIR: data, LH_AUTH_FILE: auth, LH_IGNORE_ENV_KEYS: "1", NEXT_TELEMETRY_DISABLED: "1", NEXT_FONT_GOOGLE_MOCKED_RESPONSES: fonts };
	let replyFirst, replyDone;
	const provider = loopbackProvider(() => ({ first: replyFirst?.promise, finish: replyDone.promise }));
	let browser, server, serverOutput = "";
	try {
		const reservation = createServer();
		const port = await bindSmokePort(reservation, ports);
		let providerPort;
		try { providerPort = await bindSmokePort(provider, ports); }
		finally { await new Promise(resolve => reservation.close(resolve)); }
		const base = `http://${loopback}:${port}`;
		server = spawn("npm", ["run", "dev", "--", "--hostname", loopback, "--port", String(port)],
			{ cwd: root, env: childEnv, detached: true, stdio: ["ignore", "pipe", "pipe"] });
		server.stdout.on("data", chunk => { serverOutput += chunk; });
		server.stderr.on("data", chunk => { serverOutput += chunk; });
		const deadline = Date.now() + 30_000;
		for (;;) {
			if (serverOutput.includes("Ready in")) break;
			assert.ok(server.exitCode === null && Date.now() < deadline, `Next did not start:\n${serverOutput}`);
			await delay(50);
		}
		const [settings] = await request(base, "/api/custom-provider");
		const [, configured] = await request(base, "/api/custom-provider", "POST", { baseUrl: `http://${loopback}:${providerPort}/v1`, authMode: "keyless" }, { "if-match": settings.headers.get("etag") });
		assert.ok(configured.models.some(entry => entry.id === model));
		const slot = { model: { provider: "custom", id: model } };
		await request(base, "/api/settings/models", "PUT", { strong: slot, cheap: slot, vision: slot });
		await request(base, "/api/settings/graph", "PUT", { enabled: false, rendering: false });
		browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
			env: childEnv, userDataDir: path.join(home, "browser"), headless: true, args: ["--disable-background-networking", "--disable-sync", "--no-first-run", "--disable-default-apps"] });
		for (const [scenario, description] of cases) {
			if (only && only !== scenario) continue;
			const ack = scenario === "ack";
			const preReading = scenario === "pre-reading";
			const answer = scenario !== "send" && !ack;
			const short = scenario === "short" || scenario === "stop";
			await t.test(description, async child => {
				const id = `chat_scroll_${scenario}`;
				replyFirst = ack || preReading ? Promise.withResolvers() : undefined;
				replyDone = Promise.withResolvers();
				const history = [user("u1", "Earlier synthetic question."), reply("a1", answer ? 12 : 2), user("u2", "Another synthetic question."), reply("a2", answer ? 14 : 3)];
				// The tall quiz leaves a real height deficit even after the short reply lands.
				const messages = [...(short ? [] : history), user("u3", "Synthetic start of the last turn."), reply("a3", short ? 1 : answer ? 4 : 36), ...(answer ? [quiz(preReading ? 22 : 0)] : [])];
				await writeFile(path.join(data, "chats", `${id}.json`), JSON.stringify({ id, title: "Synthetic Scroll Smoke", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), messages }));
				const page = await browser.newPage();
				const navigations = [];
				page.on("framenavigated", frame => { if (frame === page.mainFrame()) navigations.push(frame.url()); });
				const browserErrors = [];
				page.on("pageerror", error => browserErrors.push(String(error)));
				page.on("console", msg => { if (["warning", "error"].includes(msg.type())) browserErrors.push(msg.text()); });
				try {
					page.setDefaultTimeout(15_000);
					await page.setViewport({ width: 1180, height: preReading ? 1900 : short ? 920 : 880 });
					await page.setRequestInterception(true);
					const attach = preReading ? Promise.withResolvers() : undefined;
					let heldStream = false;
					page.on("request", req => {
						if (attach && !heldStream && req.url() === `${base}/api/chats/${id}/stream`) {
							heldStream = true;
							attach.resolve(req);
							return;
						}
						return req.url().startsWith(base + "/") || /^(data|blob):/.test(req.url()) ? req.continue() : req.abort();
					});
					const load = { timeout: !answer || only ? 45_000 : 15_000 }; // First route compiles cold.
					const [response] = await Promise.all([
						page.goto(`${base}/chat/${id}`, { ...load, waitUntil: "domcontentloaded" }),
						// The stats read is kicked off by ChatView's mount effect, not SSR.
						page.waitForResponse(`${base}/api/chats/${id}?view=stats`, load),
					]);
					if (response) assert.equal(response.status(), 200, serverOutput);
					else assert.equal(page.url(), `${base}/chat/${id}`, `No navigation response: ${JSON.stringify({ navigations, browserErrors })}`);
					const selector = inputSelector(answer ? "thinking-field" : "composer");
					await page.waitForFunction(selector => document.querySelector(selector)?.getBoundingClientRect().height > 0, {}, selector);
					await page.evaluate(() => document.fonts.ready.then(() => undefined));
					if (answer) {
						await page.click('[data-testid="question-dock"] button[role="radio"]:first-of-type');
						await page.waitForSelector('[data-testid="question-dock"] button[role="radio"][aria-checked="true"]');
					}
					await page.focus(selector);
					if (answer) {
						const reserveBefore = await page.$eval(spacerSelector, el => el.offsetHeight);
						for (let i = 0; i < 14; i++) {
							if (i) {
								await page.keyboard.down("Shift");
								await page.keyboard.press("Enter");
								await page.keyboard.up("Shift");
							}
							await page.keyboard.type(`Example draft line ${i + 1}`);
						}
						await page.waitForFunction((spacer, prior) => document.querySelector(spacer).offsetHeight > prior + 100, {}, spacerSelector, reserveBefore);
						await page.$eval(selector, el => {
							const selection = getSelection(), range = document.createRange();
							range.selectNodeContents(el);
							selection.removeAllRanges(); selection.addRange(range);
						});
						await page.keyboard.press("Backspace");
					}
					if (ack) {
						const reserve = await page.$eval(spacerSelector, el => el.offsetHeight);
						await page.keyboard.down("Shift");
						for (let i = 0; i < 16; i++) await page.keyboard.press("Enter");
						await page.keyboard.up("Shift");
						await page.waitForFunction((spacer, prior) => document.querySelector(spacer).offsetHeight > prior + 100, {}, spacerSelector, reserve);
					}
					await page.keyboard.type("Synthetic input.");
					assert.equal(await page.$eval(selector, el => el.textContent.trim()), "Synthetic input.");
					await bottom(page);
					if (preReading) {
						await page.mouse.move(800, 200);
						await page.mouse.wheel({ deltaY: -80 });
						await page.waitForSelector(latestSelector, { visible: true });
						await page.waitForFunction(selector => {
							const scroll = document.querySelector(selector).parentElement.parentElement;
							return scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop >= 75;
						}, {}, columnSelector);
					}
					const before = await startTrace(page);
					const distance = before.total - before.viewport - before.top;
					assert.ok(before.top > (short ? 0 : 200) && (preReading ? distance >= 75 : distance <= 2), JSON.stringify(before));
					const ackResponse = replyFirst && page.waitForResponse(res => res.url() === `${base}/api/chat` && res.request().method() === "POST" && res.ok());
					await page.keyboard.press("Enter");
					if (ackResponse) await ackResponse;
					if (ack) {
						const after = await page.waitForFunction(({ selector, columnSelector, spacerSelector, before }) => {
							const column = document.querySelector(columnSelector);
							const scroll = column.parentElement.parentElement;
							const reserve = document.querySelector(spacerSelector).offsetHeight;
							if (document.querySelector(selector)?.textContent === "" && reserve < before.reserve - 100) {
								return { top: scroll.scrollTop, total: scroll.scrollHeight, reserve };
							}
						}, {}, { selector, columnSelector, spacerSelector, before });
						const painted = await after.jsonValue();
						const trace = await page.evaluate(() => window.stopScrollSmokeTrace());
						assert.ok(!trace.some(sample => sample.token), "Provider emitted prose before the acknowledgement check");
						assert.ok(Math.min(painted.top, ...trace.map(sample => sample.top)) >= before.top - 8,
							`Acknowledgement clamped the transcript with prose withheld: ${JSON.stringify({ before, painted, trace })}`);
						await startTrace(page);
					}
					if (attach) {
						await waitForBottom(page);
						const atFloor = await page.evaluate(() => window.stopScrollSmokeTrace().at(-1));
						assert.ok(Math.abs(atFloor.top - before.top) <= 1 && atFloor.natural < atFloor.total - 100,
							`Expected submit to leave the reader at the artificial bottom: ${JSON.stringify({ before, atFloor })}`);
						await startTrace(page);
						// Deliver a short reply that has already settled when the browser
						// attaches, so the first-prose reveal cannot mask floor reclamation.
						replyFirst.resolve();
						replyDone.resolve();
						const deadline = Date.now() + 10_000;
						for (;;) {
							const [, record] = await request(base, `/api/chats/${id}`);
							if (!record.turnInFlight && JSON.stringify(record.messages).includes(firstToken)) break;
							assert.ok(Date.now() < deadline, "Short reply did not settle on the server");
							await delay(50);
						}
						const stream = await Promise.race([attach.promise, delay(10_000, null, { ref: false })]);
						assert.ok(stream, "Browser did not attach after the acknowledgement");
						await stream.continue();
						await page.waitForSelector(composerButton("Send"));
						await delay(400); // Include the exit-floor settle animation.
						const settled = await page.evaluate(() => window.stopScrollSmokeTrace());
						assert.ok(settled.some(sample => sample.token && sample.natural < sample.total), `Short prose never shared the exit floor: ${JSON.stringify(settled)}`);
						assert.ok(settled.every(({ top }) => Math.abs(top - before.top) <= 1), `Exit-floor settlement moved the reader: ${JSON.stringify({ before, atFloor, settled })}`);
						await page.mouse.wheel({ deltaY: 120 });
						await waitForNaturalHeight(page);
						return;
					}
					replyFirst?.resolve();
					await page.waitForFunction((selector, token) => document.querySelector(selector).textContent.includes(token), {}, columnSelector, firstToken);
					const trace = await page.evaluate(() => window.stopScrollSmokeTrace());
					// After the first token the fork can deliberately reveal the reply's start.
					const early = trace.filter(sample => !sample.token);
					const lowest = early.reduce((a, b) => a.top <= b.top ? a : b);
					assert.ok(lowest.top >= before.top - 8, `Transcript jumped up ${before.top - lowest.top}px before first prose: ${JSON.stringify(trace)}`);
					await page.waitForSelector(composerButton("Stop"));
					if (scenario === "resize") {
						await page.setViewport({ width: 1180, height: 660 });
						await waitForNaturalHeight(page);
					}
					if (scenario === "reading") {
						await bottom(page, false);
						await delay(300); // Let the first-prose anchor and its tail finish laying out.
						await page.mouse.move(800, 200);
						await page.mouse.wheel({ deltaY: -24 });
						await page.waitForFunction(selector => {
							const scroll = document.querySelector(selector).parentElement.parentElement;
							return scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop >= 18;
						}, {}, columnSelector);
						const reading = await startTrace(page);
						replyDone.resolve();
						await page.waitForSelector(composerButton("Send"));
						await delay(400); // Include the settle animation, not just the status flip.
						const settled = await page.evaluate(() => window.stopScrollSmokeTrace());
						assert.ok(settled.every(({ top }) => Math.abs(top - reading.top) <= 1), `Settle moved the reader: ${JSON.stringify(settled)}`);
						await waitForNaturalHeight(page);
						await page.mouse.wheel({ deltaY: -160 });
						await page.waitForSelector(latestSelector, { visible: true });
						await page.click(latestSelector);
						await waitForBottom(page);
						return;
					}
					if (scenario === "stop") await page.click(composerButton("Stop"));
					else replyDone.resolve();
					await page.waitForSelector(composerButton("Send"));
					await waitForNaturalHeight(page);
				} catch (error) {
					child.diagnostic(`${navigations.slice(-3).join(" → ")}\n${browserErrors.slice(-3).join("\n")}\n${serverOutput.slice(-6000)}`);
					throw error;
				} finally {
					replyFirst?.resolve();
					replyDone.resolve();
					await page.close();
				}
			});
		}
	} finally {
		try { await browser?.close(); }
		finally {
			provider.closeAllConnections();
			await new Promise(resolve => provider.close(resolve));
			if (server?.pid) await stopOwnedSmokeServer(server);
			await rm(home, { recursive: true, force: true });
		}
	}
});
