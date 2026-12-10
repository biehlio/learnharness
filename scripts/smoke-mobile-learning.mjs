/** #36: real session/browser acceptance, isolated records, no provider calls.
 * Run: node scripts/smoke-mobile-learning.mjs
 * Prerequisites: npm ci && npm run plugins:setup. Stages Core and authoring
 * packages before starting Next. Optional FIREFOX_PATH adds the Firefox caret check.
 * Browser transport is the external boundary; sessions/forms/settings are real.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import puppeteer from "puppeteer-core";

const root = path.resolve(import.meta.dirname, "..");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "lh-mobile-learning-"));
const evidence = fs.mkdtempSync(path.join(os.tmpdir(), "lh-mobile-evidence-"));
const data = path.join(home, "data");
fs.mkdirSync(path.join(data, "chats"), { recursive: true });
// Shape-only synthetic credential enables the real settings/catalog gate.
// Every chat POST is intercepted below, so no provider request can occur.
fs.writeFileSync(path.join(home, "auth.json"), JSON.stringify({ OPENAI_API_KEY: "sk-mobile-offline-not-a-real-key" }));
const model = { provider: "openai", id: "gpt-5.4" }, slot = { model, thinkingLevel: "low" };
const defaultSlot = { model: { provider: "openai", id: "gpt-4.1" }, thinkingLevel: "off" };
fs.writeFileSync(path.join(data, "settings.json"), JSON.stringify({ version: 1, models: { strong: defaultSlot, cheap: defaultSlot, vision: defaultSlot } }));
const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
const assistant = (id, content) => ({ id, role: "assistant", api: "anthropic-messages", provider: "fixture", model: "scripted", content, usage, stopReason: "toolUse", timestamp: 1 });
const call = (id, name, args) => ({ type: "toolCall", id, name, arguments: args });
const prose = Array.from({ length: 24 }, (_, i) => `Lesson paragraph ${i + 1}. A feeling arriving is not the same as choosing what to do with it. Consider the judgment and chosen response, not only the feeling.`).join("\n\n");
const quiz = { type: "check", nodeId: "judgment", question: "Which choice distinguishes a feeling from a chosen response?", options: [{ value: "a", label: "The feeling alone settles the judgment." }, { value: "b", label: "The chosen action matters." }, { value: "c", label: "Only calmness matters." }], correctAnswer: "b", explanation: "A chosen action matters." };
const messages = [assistant("intro", [{ type: "text", text: prose }, call("probe-end", "probe_done", { assessment: { strands: [{ strand: "Judgment", assessment: "Ready." }] } })]), { id: "probe-result", role: "toolResult", toolCallId: "probe-end", toolName: "probe_done", content: [{ type: "text", text: "Done" }], details: { ok: true }, isError: false, timestamp: 2 }, assistant("check", [call("q1", "quiz", quiz)])];
fs.writeFileSync(path.join(data, "chats/mobile_learning.json"), JSON.stringify({ version: 2, id: "mobile_learning", title: "Mobile learning regression", settings: slot, messages, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" }));
const streamHistory = messages.slice(0, 2);
const probeHistory = [assistant('probe-intro', [{ type: 'text', text: prose }])];
fs.writeFileSync(path.join(data, 'chats/probe_arrival.json'), JSON.stringify({ version: 2, id: 'probe_arrival', title: 'First probe arrival regression', settings: slot, messages: probeHistory, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }));
fs.writeFileSync(path.join(data, 'chats/mobile_stream.json'), JSON.stringify({ version: 2, id: 'mobile_stream', title: 'Streaming reading regression', settings: slot, messages: streamHistory, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }));
const require = createRequire(import.meta.url);
const { getFontAxes } = require("next/dist/compiled/@next/font/dist/google/get-font-axes.js");
const { getGoogleFontsUrl } = require("next/dist/compiled/@next/font/dist/google/get-google-fonts-url.js");
fs.writeFileSync(path.join(home, "fonts.cjs"), `module.exports=${JSON.stringify(Object.fromEntries(["JetBrains Mono", "Source Sans 3"].map(family => [getGoogleFontsUrl(family, getFontAxes(family, ["variable"], ["normal"]), "swap"), `@font-face{font-family:'${family}';src:local('Arial');font-weight:100 900}`])))};`);
const listener = net.createServer(); listener.listen(0, "127.0.0.1"); await once(listener, "listening");
const port = listener.address().port; await new Promise(resolve => listener.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const env = { PATH: process.env.PATH, HOME: home, TMPDIR: home, NODE_ENV: "development", LH_DATA_DIR: data, LH_AUTH_FILE: path.join(home, "auth.json"), LH_IGNORE_ENV_KEYS: "1", NEXT_TELEMETRY_DISABLED: "1", NEXT_FONT_GOOGLE_MOCKED_RESPONSES: path.join(home, "fonts.cjs") };
for (const task of ["plugins:build-core", "plugins:build-authoring"]) {
	const staged = spawnSync("npm", ["run", task], { cwd: root, env, encoding: "utf8" });
	assert.equal(staged.status, 0, `${task} failed; run npm ci && npm run plugins:setup first.\n${staged.stderr}`);
}
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-H", "127.0.0.1", "-p", String(port)], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
let logs = "", browser, page;
const errors = [], inputs = [];
const responseOrThrow = async promise => { const response = await promise; if (response instanceof Error) throw response; return response; };
server.stdout.on("data", chunk => { logs = (logs + chunk).slice(-30000); }); server.stderr.on("data", chunk => { logs = (logs + chunk).slice(-30000); });
try {
	await new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error("startup timed out")), 60000);
		const ready = () => { if (logs.includes("Ready in")) { clearTimeout(timer); server.stdout.off("data", ready); resolve(); } };
		server.stdout.on("data", ready); server.once("exit", code => { clearTimeout(timer); reject(new Error(`server exited ${code}: ${logs}`)); }); ready();
	});
	browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
	page = await browser.newPage(); page.setDefaultTimeout(30000); page.on("pageerror", error => errors.push(error.message));
	await page.setViewport({ width: 360, height: 760, isMobile: true, hasTouch: true });
	await page.evaluateOnNewDocument(({ history, probeHistory, settings, quiz }) => {
		const original = window.fetch.bind(window);
		const fx = window.mobileFixture = { messages: location.pathname.endsWith('/probe_arrival') ? probeHistory : history, controller: null, live: null, inputs: [], reads: 0 };
		fx.emit = event => fx.controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`));
		fx.text = text => {
			const first = !fx.live;
			fx.live = { role: 'assistant', provider: 'openai', model: 'gpt-5.4', api: 'openai-responses', content: [{ type: 'text', text }], usage: { input: 0, output: 0, totalTokens: 0, cacheRead: 0, cacheWrite: 0 }, timestamp: 3 };
			if (first) fx.emit({ type: 'message_start', message: fx.live });
			fx.emit({ type: 'message_update', message: fx.live, assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: text } });
		};
		fx.nextResponse = text => {
			fx.emit({ type: 'message_end', message: fx.live });
			fx.messages.push({ ...fx.live, id: `response-${fx.messages.length}`, stopReason: 'stop' });
			fx.live = null;
			fx.text(text);
		};
		fx.question = (toolName = 'quiz') => {
			if (!fx.live) {
				fx.live = { role: 'assistant', provider: 'openai', model: 'gpt-5.4', api: 'openai-responses', content: [], usage: { input: 0, output: 0, totalTokens: 0, cacheRead: 0, cacheWrite: 0 }, timestamp: 3 };
				fx.emit({ type: 'message_start', message: fx.live });
			}
			fx.live.content.push({ type: 'toolCall', id: 'stream-q', name: toolName, arguments: quiz });
			fx.emit({ type: 'message_update', message: fx.live });
			fx.emit({ type: 'message_end', message: fx.live });
			fx.emit({ type: 'tool_execution_end', toolCallId: 'stream-q', toolName, isError: false, result: { content: [{ type: 'text', text: 'Question posed' }], details: null } });
			fx.messages.push({ ...fx.live, id: 'stream-response', stopReason: 'toolUse' });
			fx.controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n')); fx.controller.close(); fx.controller = null;
		};
		window.fetch = async (input, init) => {
			const url = new URL(String(input), location.href);
			if (url.pathname === '/api/chat' && ['mobile_stream', 'probe_arrival'].includes(JSON.parse(init.body).chatId)) {
				const event = JSON.parse(init.body).input; fx.inputs.push(event);
				if (event.type !== 'text') return Response.json({ error: 'Offline fixture: answer captured without a provider call' }, { status: 503 });
				fx.messages.push({ id: 'stream-user', role: 'user', content: event.text, timestamp: 2 });
				return Response.json({ ok: true });
			}
			if (['/api/chats/mobile_stream', '/api/chats/probe_arrival'].includes(url.pathname)) { fx.reads++; return Response.json({ messages: fx.messages, settings, turns: [] }); }
			if (['/api/chats/mobile_stream/stream', '/api/chats/probe_arrival/stream'].includes(url.pathname)) return new Response(new ReadableStream({ start(controller) { fx.controller = controller; fx.emit({ type: 'agent_start' }); fx.emit({ type: 'turn_start' }); } }));
			return original(input, init);
		};
	}, { history: streamHistory, probeHistory, settings: slot, quiz });
	await page.setRequestInterception(true);
	page.on("request", request => {
		const url = new URL(request.url());
		if (url.origin !== origin) return void request.abort();
		if (url.pathname === "/api/models") return void request.respond({ status: 200, contentType: "application/json", body: JSON.stringify({ models: [{ ...model, name: "GPT-5.4", input: ["text"], supportedLevels: ["off", "low", "medium", "high"], contextWindow: 272000, maxTokens: 1024, cost: null }, { ...defaultSlot.model, name: "GPT-4.1", input: ["text"], supportedLevels: ["off"], contextWindow: 1047576, maxTokens: 1024, cost: null }], providers: [{ id: "openai", keyPresent: true }], slots: { strong: defaultSlot, cheap: defaultSlot, vision: defaultSlot }, rolePins: {} }) });
		if (url.pathname === "/api/chat") { inputs.push(JSON.parse(request.postData()).input); return void request.respond({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Offline fixture: request captured" }) }); }
		void request.continue();
	});
	if (process.argv.includes('--probe-arrival')) {
		for (const scenario of [
			{ width: 360, intro: true, history: false },
			{ width: 360, intro: false, history: false },
			{ width: 360, intro: true, history: true },
			{ width: 1280, intro: true, history: false },
			{ width: 1280, intro: true, history: true },
		]) {
			await page.setViewport({ width: scenario.width, height: 760, isMobile: true, hasTouch: true });
			await page.goto(origin + '/chat/probe_arrival', { waitUntil: 'domcontentloaded', timeout: 120000 });
			await page.waitForSelector('[data-testid="composer"] [data-file-path-input]');
			await page.waitForFunction(() => window.mobileFixture.reads > 0);
			await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
			await page.type('[data-testid="composer"] [data-file-path-input]', 'Start the first probe');
			await page.locator('[data-testid="composer"] button[aria-label="Send"]').click();
			await page.waitForFunction(() => !!window.mobileFixture.controller);
			if (scenario.intro) {
				await page.evaluate(() => window.mobileFixture.text('FIRST PROBE INTRO.\n\n' + Array.from({ length: 12 }, (_, i) => `Opening paragraph ${i}. Consider the judgment and chosen response, not only the feeling.`).join('\n\n')));
				await page.waitForFunction(() => document.body.textContent.includes('Opening paragraph 11.'));
			}
			await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
			let historyTop;
			if (scenario.history) {
				await page.mouse.move(scenario.width / 2, 200);
				await page.mouse.wheel({ deltaY: -20000 });
				await page.waitForFunction(() => document.querySelector('.lh-source-passage').getBoundingClientRect().top > 59);
				await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
				historyTop = await page.$eval('.lh-source-passage', node => node.getBoundingClientRect().top);
			}
			await page.evaluate(() => window.mobileFixture.question('probe'));
			if (scenario.history) {
				await page.waitForSelector('[data-testid="question-dock-bar"]', { visible: true });
				await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
				assert.ok(Math.abs(await page.$eval('.lh-source-passage', node => node.getBoundingClientRect().top) - historyTop) < 3, 'probe arrival must preserve older history');
			} else {
				await page.waitForSelector('[data-question-part]', { visible: true });
				await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
				const probeTop = await page.$eval('[data-question-part]', node => node.getBoundingClientRect().top);
				assert.ok(probeTop >= 59 && probeTop < (scenario.width < 768 ? 110 : 650), `first probe must automatically start in view (${probeTop}): ${JSON.stringify(scenario)}`);
			}
			await page.screenshot({ path: path.join(evidence, `probe-${scenario.width}-${scenario.intro}-${scenario.history}.png`) });
		}
		assert.deepEqual(errors, []);
		console.log(`PASS: automatic first probe, tool-only probe, and history preservation on mobile/desktop. Evidence: ${evidence}`);
	} else {
	const hydrated = page.waitForResponse(response => new URL(response.url()).pathname === "/api/chats/mobile_learning" && response.ok()).catch(error => error);
	await page.goto(origin + "/chat/mobile_learning", { waitUntil: "domcontentloaded", timeout: 120000 });
	const hydrationResult = await hydrated;
	if (hydrationResult instanceof Error) throw hydrationResult;
	await page.waitForSelector('[data-testid="teach-check-reveal"]');
	await page.locator('[data-testid="teach-check-reveal"]').click();
	await page.waitForSelector('[data-question-options] [role="radio"]', { visible: true });
	await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
	const questionTop = await page.$eval('[data-question-part]', node => node.getBoundingClientRect().top);
	assert.ok(questionTop >= 59 && questionTop < 110, `revealed question must begin at the reading viewport's top (${questionTop})`);
	assert.equal(await page.$('[data-testid="confidence-slider"]'), null);
	assert.ok(await page.$('[data-testid="thinking-field"] [aria-label="Increase confidence"]'));
	await page.locator('[aria-label="Increase confidence"]').click();
	assert.equal(await page.$eval('[data-testid="confidence-value"]', node => node.textContent), '70%');
	assert.equal(await page.$eval('[data-testid="confidence-value"]', node => getComputedStyle(node).color), 'rgb(132, 204, 22)');
	await page.locator('[aria-label="Decrease confidence"]').click();
	for (const width of [320, 360, 1024, 1440]) {
		await page.setViewport({ width, height: 760, isMobile: true, hasTouch: true });
		await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
		const collapsed = await page.$('[data-testid="question-dock-bar"]');
		if (collapsed && await collapsed.evaluate(node => node.checkVisibility())) await collapsed.click();
		await page.waitForFunction(() => !!document.querySelector('[data-testid="thinking-field"] [aria-label="Start dictation"]'));
		const controls = await page.$eval('[data-testid="thinking-field"]', field => {
			const box = field.getBoundingClientRect();
			return [...field.querySelectorAll('[aria-label="Answer confidence"], [aria-label="Start dictation"], [aria-label="Submit answer"]')].map(node => {
				const rect = node.getBoundingClientRect();
				return { label: node.getAttribute('aria-label'), top: rect.top, inside: rect.left >= box.left && rect.right <= box.right };
			});
		});
		const edges = await page.evaluate(() => {
			const field = document.querySelector('[data-testid="thinking-field"]');
			const shell = document.querySelector('[data-attachment-composer]').getBoundingClientRect();
			const card = document.querySelector('[data-mobile-question-host]')?.firstElementChild?.getBoundingClientRect();
			const column = getComputedStyle(document.querySelector('.lh-transcript-column'));
			return { border: getComputedStyle(field).borderTopWidth, padding: column.paddingLeft, matches: !card || Math.abs(card.left - shell.left) < 1 && Math.abs(card.right - shell.right) < 1 };
		});
		assert.equal(edges.border, '0px', 'thinking has no extra inner border');
		assert.equal(edges.padding, '16px', 'cards share the dock side padding');
		assert.ok(edges.matches, `${width}px probe and thinking shell share outer edges`);
		assert.ok(controls.every(control => control.inside), `${width}px controls must fit: ${JSON.stringify(controls)}`);
		assert.ok(Math.max(...controls.map(control => control.top)) - Math.min(...controls.map(control => control.top)) < 10, `${width}px controls share a row`);
		await page.screenshot({ path: path.join(evidence, `confidence-${width}.png`) });
	}
	await page.setViewport({ width: 360, height: 760, isMobile: true, hasTouch: true });
	await page.waitForSelector('[aria-label="Next answer"]');
	assert.equal(await page.$$eval('[data-testid="reading-thinking-field"]', fields => fields.some(field => field.checkVisibility())), false, "reading-thoughts must hide once the check is revealed");
	// First vertical slice: a real built-in quiz, including the IDK slide.
	assert.ok(await page.$('button[aria-label="Next answer"]'), "mobile check must expose the carousel's next-answer control");
	for (const expected of ["2 / 4", "3 / 4", "4 / 4", "1 / 4"]) {
		await page.locator('button[aria-label="Next answer"]').click();
		await page.waitForFunction(expected => document.querySelector('[aria-label="Answer position"]')?.textContent === expected, {}, expected);
	}
	await page.locator('button[aria-label="Previous answer"]').click();
	await page.waitForFunction(() => document.querySelector('[aria-label="Answer position"]')?.textContent === "4 / 4");
	const waitForAnswerPaint = index => page.waitForFunction(index => {
		const viewport = document.querySelector('[aria-label="Answer choices"]');
		const button = viewport?.querySelector(`[data-kbdrow="${index}"]`);
		return button && Math.abs(button.getBoundingClientRect().left - viewport.getBoundingClientRect().left) <= 3;
	}, {}, index);
	const swipe = async direction => {
		const box = await page.$eval('[aria-label="Answer choices"]', node => node.getBoundingClientRect().toJSON());
		const left = box.x + 20, right = box.right - 20, y = box.y + 40;
		const from = direction === 'next' ? right : left, to = direction === 'next' ? left : right;
		const touch = await page.createCDPSession();
		await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from, y }] });
		for (let i = 1; i <= 12; i++) {
			await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from + (to - from) * i / 12, y }] });
			await new Promise(resolve => setTimeout(resolve, 10));
		}
		await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await touch.detach();
	};
	await waitForAnswerPaint(3);
	await swipe('next'); await page.waitForFunction(() => document.querySelector('[aria-label="Answer position"]')?.textContent === '1 / 4');
	await waitForAnswerPaint(0);
	await swipe('previous'); await page.waitForFunction(() => document.querySelector('[aria-label="Answer position"]')?.textContent === '4 / 4');
	await waitForAnswerPaint(3);
	assert.equal(await page.$$eval('[role="radio"][aria-checked="true"]', list => list.length), 0, "browsing is not selection");
	await page.screenshot({ path: path.join(evidence, "carousel.png") });
	const scrollTop = () => page.$eval('.lh-source-passage', passage => {
		for (let node = passage.parentElement; node; node = node.parentElement) {
			if (/auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight) return node.scrollTop;
		}
		throw new Error('No lesson scroll surface');
	});
	const beforeDrag = await scrollTop();
	const questionBox = await page.$eval('[data-question-part]', node => node.getBoundingClientRect().toJSON());
	const cdp = await page.createCDPSession();
	await cdp.send('Input.synthesizeScrollGesture', { x: Math.round(questionBox.x + questionBox.width / 2), y: Math.round(questionBox.y + 20), yDistance: 200, speed: 400, gestureSourceType: 'touch' });
	await cdp.detach();
	assert.ok(await scrollTop() < beforeDrag - 50, 'swiping vertically over the question must scroll back through the lesson, not a separate overlay');
	assert.ok(await page.$('[data-testid="question-dock"] button[aria-label="Submit answer"]'), 'mobile submission must be an accessible icon control');
	await page.focus('[data-testid="thinking-field"] [data-file-path-input]');
	await page.keyboard.press('Tab');
	assert.equal(await page.evaluate(() => document.activeElement?.closest('[data-kbdrow]')?.getAttribute('data-kbdrow')), '0', 'Tab from thinking must focus the portaled answer choices');
	await page.keyboard.press('ArrowDown');
	assert.equal(await page.evaluate(() => document.activeElement?.closest('[data-kbdrow]')?.getAttribute('data-kbdrow')), '1');
	await page.keyboard.press('Tab');
	assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('[data-testid="thinking-field"] [data-file-path-input]')), true, 'Tab from answers returns to thinking');
	assert.equal(await page.$eval('[data-testid="thinking-field"] [data-file-path-input]', field => field.getAttribute('aria-placeholder')), 'Why this answer?', 'retain prototype A’s short mobile placeholder so it does not wrap into the compact action row');
	const thinkingHeight = await page.$eval('[data-testid="thinking-field"] [data-file-path-input]', field => field.getBoundingClientRect().height);
	assert.ok(thinkingHeight <= 44, `empty thinking editor should be compact, got ${thinkingHeight}px`);
	assert.ok(await page.$('[data-testid="question-dock"] form [aria-label="Start dictation"]'), 'real microphone control must be beside submit in the question form');
	assert.equal(await page.$$eval('[data-testid="stats-model"]', nodes => nodes.some(node => node.checkVisibility())), false, 'mobile footer must not expose inline model pills');
	assert.ok(await page.$('button[aria-label^="Context usage"]'), 'mobile context usage must expose a compact ring');
	await page.locator('button[aria-label="Open sidebar"]').click();
	await page.locator('[data-testid="settings-entry"]').click();
	await page.locator('[data-testid="settings-nav-agent"]').click();
	await page.waitForSelector('[data-testid="current-session-settings"]');
	await page.waitForFunction(() => document.querySelector('[data-testid="current-session-settings"] [data-testid="stats-thinking"]')?.textContent.includes('low'));
	await page.locator('[data-testid="current-session-settings"] [data-testid="stats-thinking"]').click();
	const reasoningWrite = page.waitForResponse(response => response.url().endsWith('/api/chats/mobile_learning/settings') && response.request().method() === 'PUT').catch(error => error);
	await page.locator('[data-testid="thinking-option-medium"]').click();
	assert.equal((await responseOrThrow(reasoningWrite)).status(), 200);
	const storedReasoning = await page.evaluate(() => fetch('/api/chats/mobile_learning').then(r => r.json()));
	assert.equal(storedReasoning.settings.thinkingLevel, 'medium');
	assert.deepEqual((await page.evaluate(() => fetch('/api/settings').then(r => r.json()))).settings.models.strong, defaultSlot, 'session edit must not change new-session defaults');
	await page.locator('[data-testid="current-session-settings"] [data-testid="stats-model"]').click();
	const modelWrite = page.waitForResponse(response => response.url().endsWith('/api/chats/mobile_learning/settings') && response.request().method() === 'PUT').catch(error => error);
	await page.locator('[data-testid="model-option-gpt-4_1"]').click();
	assert.equal((await responseOrThrow(modelWrite)).status(), 200);
	assert.equal((await page.evaluate(() => fetch('/api/chats/mobile_learning').then(r => r.json()))).settings.model.id, 'gpt-4.1');
	await page.locator('[data-testid="slot-model-strong"]').click();
	const defaultsWrite = page.waitForResponse(response => response.url().endsWith('/api/settings/models') && response.request().method() === 'PUT').catch(error => error);
	await page.locator('[data-testid="model-option-gpt-5_4"]').click();
	assert.equal((await responseOrThrow(defaultsWrite)).status(), 200);
	assert.equal((await page.evaluate(() => fetch('/api/chats/mobile_learning').then(r => r.json()))).settings.model.id, 'gpt-4.1', 'changing defaults must not rebind this session');
	await page.locator('[data-testid="settings-close"]').click();
	await page.waitForFunction(() => document.querySelector('button[aria-label^="Context usage"]')?.getAttribute('aria-label').includes('1M'));
	assert.equal(await page.$$eval('[data-testid="stats-model"]', nodes => nodes.some(node => node.checkVisibility())), false, 'model reader must work without a visible footer selector');
	await page.goto(origin + '/chat/mobile_stream', { waitUntil: 'domcontentloaded', timeout: 120000 });
	await page.waitForSelector('[data-testid="composer"] [data-file-path-input]');
	await page.waitForSelector('[data-testid="composer"] [aria-label="Start dictation"]');
	await page.type('[data-testid="composer"] [data-file-path-input]', 'Explain the distinction');
	await page.locator('[data-testid="composer"] button[aria-label="Send"]').click();
	await page.waitForFunction(() => !!window.mobileFixture.controller);
	await page.evaluate(() => window.mobileFixture.text('READ FROM HERE. A feeling is not a chosen action.'));
	await page.waitForFunction(() => [...document.querySelectorAll('.lh-source-passage')].some(node => node.textContent.startsWith('READ FROM HERE.')));
	await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
	const readingY = () => page.evaluate(() => [...document.querySelectorAll('.lh-source-passage')].find(node => node.textContent.startsWith('READ FROM HERE.')).getBoundingClientRect().top);
	const firstY = await readingY();
	assert.ok(firstY >= 59 && firstY < 200, `the new explanation must begin in view, not remain below history (${firstY})`);
	await page.evaluate(() => window.mobileFixture.text('READ FROM HERE. A feeling is not a chosen action.\n\n' + Array.from({ length: 36 }, (_, i) => `New paragraph ${i}. The learner should still see the beginning rather than being carried to the end.`).join('\n\n')));
	await page.waitForFunction(() => document.body.textContent.includes('New paragraph 35.'));
	await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
	assert.ok(Math.abs(await readingY() - firstY) < 3, 'stream growth must not move the beginning of unread prose out of view');
	await page.screenshot({ path: path.join(evidence, 'stream-holds-unread.png') });
	await page.evaluate(() => {
		// Observe after React's root click listener, then inject the next chunk
		// in the same turn. A target listener would measure BEFORE the handler.
		document.addEventListener('click', () => {
			const passage = document.querySelector('.lh-source-passage');
			for (let node = passage.parentElement; node; node = node.parentElement) if (/auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight) {
				window.mobileFixture.jumpGapAtTap = node.scrollHeight - node.clientHeight - node.scrollTop;
				const viewport = node.getBoundingClientRect();
				const paragraphs = [...node.querySelectorAll('.lh-source-passage p')];
				const index = paragraphs.findIndex(paragraph => paragraph.getBoundingClientRect().bottom > viewport.top && paragraph.getBoundingClientRect().top < viewport.bottom);
				window.mobileFixture.jumpParagraphAtTap = { index, text: paragraphs[index].textContent, top: paragraphs[index].getBoundingClientRect().top };
				break;
			}
			window.mobileFixture.text(window.mobileFixture.live.content[0].text + '\n\nA new chunk immediately after tapping jump.');
		}, { once: true });
	});
	await page.locator('button[aria-label="Scroll to latest"]').click();
	await page.waitForFunction(() => document.body.textContent.includes('A new chunk immediately after tapping jump.'));
	assert.ok(await page.evaluate(() => window.mobileFixture.jumpGapAtTap < 2), 'mobile jump must reach the text available at the tap synchronously, before another chunk can interrupt');
	await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
	const jumpPosition = await page.evaluate(() => {
		const atTap = window.mobileFixture.jumpParagraphAtTap;
		const paragraph = document.querySelectorAll('.lh-source-passage p')[atTap.index];
		return { atTap: atTap.top, afterChunk: paragraph.textContent === atTap.text ? paragraph.getBoundingClientRect().top : null };
	});
	assert.ok(jumpPosition.afterChunk !== null && Math.abs(jumpPosition.afterChunk - jumpPosition.atTap) < 3, `post-tap chunks must return to holding the deliberate reading position: ${JSON.stringify(jumpPosition)}`);
	const afterExplicitJump = await readingY();
	// Resume reading above the tail after deliberately jumping there. Check
	// arrival must preserve this unread position, not re-enable following.
	await page.mouse.move(180, 200); await page.mouse.wheel({ deltaY: -400 });
	await page.waitForFunction(previous => [...document.querySelectorAll('.lh-source-passage')].find(node => node.textContent.startsWith('READ FROM HERE.')).getBoundingClientRect().top > previous + 300, {}, afterExplicitJump);
	await page.evaluate(async () => {
		let previous, stable = 0;
		for (let frame = 0; frame < 120; frame++) {
			await new Promise(resolve => requestAnimationFrame(resolve));
			const y = [...document.querySelectorAll('.lh-source-passage')].find(node => node.textContent.startsWith('READ FROM HERE.')).getBoundingClientRect().top;
			stable = previous !== undefined && Math.abs(y - previous) < 0.05 ? stable + 1 : 0;
			if (stable >= 4) return y;
			previous = y;
		}
		throw new Error('Reading scroll did not settle');
	});
	const visibleBeforeCheck = await page.evaluate(() => {
		const paragraph = [...document.querySelectorAll('.lh-source-passage p')].find(node => node.textContent.startsWith('New paragraph') && node.getBoundingClientRect().top >= 60 && node.getBoundingClientRect().bottom < 600);
		if (!paragraph) throw new Error('No visible reading paragraph');
		return { text: paragraph.textContent, top: paragraph.getBoundingClientRect().top };
	});
	await page.evaluate(() => window.mobileFixture.question());
	await page.waitForSelector('[data-testid="teach-check-reveal"]', { visible: true });
	await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
	const visibleAfterCheck = await page.evaluate(text => [...document.querySelectorAll('.lh-source-passage p')].find(node => node.textContent === text)?.getBoundingClientRect().top, visibleBeforeCheck.text);
	assert.ok(Math.abs(visibleAfterCheck - visibleBeforeCheck.top) < 3, `arriving check must not move the paragraph being read (${visibleBeforeCheck.top} → ${visibleAfterCheck})`);
	await page.type('[data-testid="reading-thinking-field"] [data-file-path-input]', 'Thoughts while reading');
	await page.locator('[data-testid="teach-check-reveal"]').click();
	await page.waitForSelector('[aria-label="Next answer"]', { visible: true });
	await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
	const revealedTop = await page.$eval('[data-question-part]', node => node.getBoundingClientRect().top);
	assert.ok(revealedTop >= 59 && revealedTop < 110, `streamed check reveal must not restore the prior lesson paragraph (${revealedTop})`);
	await page.type('[data-testid="thinking-field"] [data-file-path-input]', 'My separate reasoning');
	for (const expected of ['2 / 4', '3 / 4', '4 / 4']) {
		await page.locator('[aria-label="Next answer"]').click();
		await page.waitForFunction(expected => document.querySelector('[aria-label="Answer position"]')?.textContent === expected, {}, expected);
	}
	await page.locator('[data-question-options] [data-kbdrow="3"]').click();
	assert.equal(await page.$eval('[aria-label="Increase confidence"]', button => button.disabled), true, 'IDK disables confidence');
	await page.setViewport({ width: 360, height: 480, isMobile: true, hasTouch: true });
	await page.waitForFunction(() => { const box = document.querySelector('button[aria-label="Submit answer"]').getBoundingClientRect(); return box.top >= 0 && box.bottom <= 480; });
	await page.setViewport({ width: 1024, height: 768, isMobile: true, hasTouch: true });
	await page.waitForFunction(() => !document.querySelector('[aria-label="Next answer"]'));
	assert.equal(await page.$eval('[data-testid="thinking-field"] [data-file-path-input]', field => field.textContent), 'My separate reasoning');
	assert.equal(await page.$eval('[aria-label="Increase confidence"]', button => button.disabled), true);
	assert.ok(await page.$('[data-testid="thinking-field"] [aria-label="Start dictation"]'), 'desktop microphone must also be inside thinking');
	assert.equal(await page.$eval('[data-testid="thinking-field"] button[aria-label="Submit answer"]', button => button.textContent.trim()), '', 'retain the compact up-arrow submission button');
	await page.setViewport({ width: 360, height: 760, isMobile: true, hasTouch: true });
	await page.waitForSelector('button[aria-label="Submit answer"]');
	await page.locator('button[aria-label="Submit answer"]').click();
	await page.waitForFunction(() => window.mobileFixture.inputs.length === 2);
	const delivered = await page.evaluate(() => window.mobileFixture.inputs.at(-1));
	assert.equal(delivered.type, 'answer'); assert.equal(delivered.answer.dontKnow, true);
	assert.equal(delivered.answer.thinking, 'My separate reasoning');
	assert.equal(delivered.answer.readingThinking, 'Thoughts while reading', 'hidden reading channel must survive reveal + viewport changes');
	// Desktop uses the same response-start policy, without hijacking history.
	await page.setViewport({ width: 1280, height: 900, isMobile: false, hasTouch: false });
	await page.goto(origin + '/chat/mobile_stream', { waitUntil: 'domcontentloaded', timeout: 120000 });
	await page.waitForSelector('[data-testid="composer"] [data-file-path-input]');
	await page.type('[data-testid="composer"] [data-file-path-input]', 'Desktop response start');
	await page.locator('[data-testid="composer"] button[aria-label="Send"]').click();
	await page.waitForFunction(() => !!window.mobileFixture.controller);
	await page.evaluate(() => window.mobileFixture.text('DESKTOP START. Read from here.'));
	await page.waitForFunction(() => document.body.textContent.includes('DESKTOP START.'));
	await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
	const desktopStart = () => page.evaluate(() => [...document.querySelectorAll('.lh-source-passage')].find(node => node.textContent.startsWith('DESKTOP START.')).getBoundingClientRect().top);
	const desktopY = await desktopStart();
	assert.ok(desktopY >= 59 && desktopY < 150, `desktop starts at the response top (${desktopY})`);
	await page.evaluate(() => window.mobileFixture.text('DESKTOP START. Read from here.\n\n' + Array.from({ length: 40 }, (_, i) => `Desktop paragraph ${i}. Streaming should not carry the reader to the bottom.`).join('\n\n')));
	await page.waitForFunction(() => document.body.textContent.includes('Desktop paragraph 39.'));
	await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
	assert.ok(Math.abs(await desktopStart() - desktopY) < 3, 'desktop stream growth holds the start');
	await page.evaluate(() => window.mobileFixture.nextResponse('SECOND RESPONSE. This is a new native response in the same run.'));
	await page.waitForFunction(() => document.body.textContent.includes('SECOND RESPONSE.'));
	await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
	const secondY = await page.evaluate(() => [...document.querySelectorAll('.lh-source-passage')].find(node => node.textContent.startsWith('SECOND RESPONSE.')).getBoundingClientRect().top);
	assert.ok(secondY >= 59 && secondY < 150, `next native response gets its own start (${secondY})`);
	// Read older history before another response arrives.
	await page.mouse.move(600, 200);
	await page.mouse.wheel({ deltaY: -20000 });
	await page.waitForFunction(() => document.querySelector('.lh-source-passage').getBoundingClientRect().top > 59);
	await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
	const historyY = await page.$eval('.lh-source-passage', node => node.getBoundingClientRect().top);
	await page.evaluate(() => window.mobileFixture.nextResponse('THIRD RESPONSE. Do not interrupt history.'));
	await page.waitForFunction(() => document.body.textContent.includes('THIRD RESPONSE.'));
	await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 500)));
	assert.ok(Math.abs(await page.$eval('.lh-source-passage', node => node.getBoundingClientRect().top) - historyY) < 3, 'new response preserves older history being read');
	await page.screenshot({ path: path.join(evidence, 'desktop-preserves-history.png') });
	assert.deepEqual(errors, []);
	for (const firefox of [undefined, ...(process.env.FIREFOX_PATH ? [process.env.FIREFOX_PATH] : [])]) {
		const caret = spawnSync(process.execPath, ['scripts/smoke-placeholder-caret.mjs'], { cwd: root, stdio: 'inherit', env: { ...env, LH_SMOKE_ORIGIN: origin, CHROME_PATH: process.env.CHROME_PATH, FIREFOX_PATH: firefox } });
		assert.equal(caret.status, 0, 'shared placeholder caret regression');
	}
	console.log(`PASS: mobile carousel/touch scrolling, colored confidence + microphone at 320/360/1024/1440px, current-session settings APIs, question reveal, desktop/mobile response-start anchoring, history preservation, IDK + draft retention across viewport changes, and captured answer channels. Physical-phone keyboard not checked. Evidence: ${evidence}`);
	}
} catch (error) {
	await page?.screenshot({ path: path.join(evidence, "failure.png") }).catch(() => {});
	console.error(logs);
	console.error('Failure evidence:', evidence, await page?.evaluate(() => ({ position: document.querySelector('[aria-label="Answer position"]')?.textContent, errors: document.querySelector('[role="alert"]')?.textContent, question: document.querySelector('[data-question-part]')?.getBoundingClientRect().toJSON(), scrolls: [...document.querySelectorAll('*')].filter(node => node.scrollHeight > node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY)).map(node => ({ tag: node.tagName, cls: node.className, top: node.scrollTop, height: node.clientHeight, total: node.scrollHeight, tail: node.style.getPropertyValue('--lh-reading-tail'), rect: node.getBoundingClientRect().toJSON() })), tail: document.querySelector('[data-testid="dock-spacer"]')?.getBoundingClientRect().toJSON() })).catch(() => null));
	throw error;
} finally {
	fs.writeFileSync(path.join(evidence, "browser-errors.json"), JSON.stringify(errors));
	await browser?.close();
	if (server.exitCode === null) { server.kill("SIGTERM"); await once(server, "exit"); }
	fs.rmSync(home, { recursive: true, force: true });
}
