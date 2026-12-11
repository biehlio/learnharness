// Real-component browser fixture; no application server, saved session, or live model.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
const require = createRequire(import.meta.url);
const output = path.resolve(process.env.CARD_EVIDENCE_DIR ?? "/tmp/issue-59/browser");
fs.mkdirSync(output, { recursive: true });
const { build } = require("esbuild");
const tailwindRequire = createRequire(require.resolve("@tailwindcss/postcss"));
const { compile } = tailwindRequire("@tailwindcss/node");
const bundle = await build({ entryPoints: ["tests/fixtures/mobile-learn-card.tsx"], bundle: true, write: false,
	format: "iife", platform: "browser", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
	plugins: [{ name: "unused-node-crypto", setup(builder) { builder.onResolve({ filter: /^node:crypto$/ }, () => ({ path: "node:crypto", external: true, sideEffects: false })); } }],
});
fs.writeFileSync(path.join(output, "browser.js"), bundle.outputFiles[0].text);
const compiler = await compile(fs.readFileSync("app/globals.css", "utf8"), { base: path.resolve("app"), onDependency() {} });
const candidates = new Set();
for (const file of ["components/chat.tsx", "components/question-dock.tsx", "components/mobile-session.tsx", "components/question-choices.tsx", "components/confidence-submit.tsx", "components/ui/button.tsx", "components/ai-elements/conversation.tsx", "components/stats-bar.tsx", "components/path-input.tsx"]) {
	for (const word of fs.readFileSync(file, "utf8").split(/[\s"'`]+/)) candidates.add(word);
}
fs.writeFileSync(path.join(output, "browser.html"), `<!doctype html><html lang="en" class="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${compiler.build([...candidates])}</style></head><body><div id="root"></div><script src="browser.js"></script></body></html>`);
const puppeteer = require("puppeteer-core");
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true,
	userDataDir: path.join(output, "chrome-profile"), args: ["--no-first-run"] });
const results = [], errors = [];
const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
try {
	const page = await browser.newPage();
	page.on("pageerror", error => errors.push(String(error)));
	await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
	await page.goto(pathToFileURL(path.join(output, "browser.html")).href);
	await page.waitForSelector('[data-testid="question-dock"]', { visible: true });
	await page.waitForSelector('[aria-label="Hide answer card"]', { visible: true, timeout: 3000 });

	await page.click('[role="radio"]');
	const selected = await page.$eval('[aria-label="Selected answer"]', element => element.textContent);
	await page.click('[aria-label="Next answer"]');
	await page.waitForFunction(() => document.querySelector('[aria-label="Answer position"]')?.textContent === '2 / 3');
	assert.equal(await page.$eval('[aria-label="Selected answer"]', element => element.textContent), selected);
	await page.type('[data-testid="thinking-field"] [data-file-path-input]', 'My retained reasoning');
	await page.focus('[data-confidence-trigger]'); await page.keyboard.press('Enter');
	await page.waitForSelector('[role="slider"]'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter');
	const grip = await page.$eval('[aria-label="Hide answer card"]', element => { const rect = element.getBoundingClientRect(); return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, text: element.textContent }; });
	assert.equal(grip.text, "");
	const cdp = await page.createCDPSession();

	await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: grip.x, y: grip.y }] });
	await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: grip.x, y: grip.y + 71 }] });
	await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	assert.equal(await page.$eval('[data-testid="question-dock"]', element => element.getBoundingClientRect().height > 0), true, '71px grip drag must not hide');
	await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: grip.x, y: grip.y }] });
	await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: grip.x, y: grip.y + 72 }] });
	await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	await page.waitForFunction(() => document.querySelector('[data-testid="question-dock"]')?.getBoundingClientRect().height === 0);
	assert.equal(await page.$('[data-testid="question-dock-bar"]'), null);
	results.push("390x844: grip has no visible text, 71px drag remains open; 72px touch drag hides entire card without minimized control");

	await page.evaluate(() => { const scroll = document.querySelector('[role="log"] > div'); scroll.scrollTop = scroll.scrollHeight - scroll.clientHeight - 100; });
	await new Promise(resolve => setTimeout(resolve, 100));
	await page.evaluate(() => { const scroll = document.querySelector('[role="log"] > div'); scroll.scrollTop = scroll.scrollHeight; });
	await page.waitForFunction(() => document.querySelector('[data-testid="question-dock"]')?.getBoundingClientRect().height > 0, { timeout: 3000 });

	assert.equal(await page.$eval('[aria-label="Answer position"]', element => element.textContent), '2 / 3');
	assert.equal(await page.$eval('[aria-label="Selected answer"]', element => element.textContent), selected);
	assert.equal(await page.$eval('[data-testid="thinking-field"] [data-file-path-input]', element => element.textContent), 'My retained reasoning');
	assert.equal(await page.$eval('[data-confidence-trigger]', element => element.textContent), '70%');
	results.push("Browsing is independent from selection; leaving/returning to bottom restores last-browsed position, selection, thinking and 70% confidence");
	await page.evaluate(() => { Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => 400 }); visualViewport.dispatchEvent(new Event('resize')); });
	await new Promise(resolve => setTimeout(resolve, 100));
	const keyboardBounds = await page.$eval('[data-testid="question-dock"]', element => { const rect = element.getBoundingClientRect(); return { top: rect.top, bottom: rect.bottom }; });
	assert.ok(keyboardBounds.bottom <= 400 && keyboardBounds.top >= 0, `card must fit simulated visual viewport: ${JSON.stringify(keyboardBounds)}`);
	assert.equal(await page.$eval('[aria-label="Submit answer"]', element => { const rect = element.getBoundingClientRect(); return rect.top >= 0 && rect.bottom <= 400; }), true);
	results.push("VisualViewport resize boundary: full card and pinned Submit fit within simulated 400px available height (not physical IME evidence)");

	await cdp.detach();

	const load = async (width = 390, query = '', electron = false) => {
		await page.setUserAgent(electron ? 'Mozilla/5.0 Electron/44.9.3' : 'Mozilla/5.0 Chrome/131 Mobile');
		await page.setViewport({ width, height: 844, isMobile: width < 768, hasTouch: width < 768 });
		await page.goto(pathToFileURL(path.join(output, 'browser.html')).href + query);
		await page.waitForSelector('[data-testid="question-dock"]');
		await pause(450);
	};
	const scrollLesson = async distance => { await page.evaluate(distance => { const scroll = document.querySelector('[role="log"] > div'); scroll.scrollTop = scroll.scrollHeight - scroll.clientHeight - distance; }, distance); await pause(100); };
	const visible = () => page.$eval('[data-testid="question-dock"]', element => element.getBoundingClientRect().height > 0);
	for (const width of [390, 320, 767]) {
		await load(width, '?long');
		assert.equal(await visible(), true, 'predictions open immediately');
		const shell = await page.$eval('[data-testid="question-dock"]', element => element.closest('[data-attachment-composer]').getBoundingClientRect().height);
		assert.ok(shell <= 844 * .7 + 1, `${width}px: shell height ${shell} must be capped at 70%`);
		assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
		const body = '[data-testid="question-dock"] [data-dock-scroll-area]';
		assert.equal(await page.$eval(body, element => element.scrollHeight > element.clientHeight), true);
		const lessonPosition = await page.$eval('[role="log"] > div', element => element.scrollTop);
		await page.$eval(body, element => { element.scrollTop = 300; });
		await pause(100); assert.equal(await visible(), true, 'internal question scrolling never hides');
		const bodyBounds = await page.$eval(body, element => { const rect = element.getBoundingClientRect(); return { x: rect.x + 30, y: rect.y + 30 }; });
		await page.mouse.move(bodyBounds.x, bodyBounds.y); await page.mouse.wheel({ deltaY: 10000 }); await pause(150);
		assert.equal(await visible(), true, 'scrolling at internal boundary never hides');
		assert.equal(await page.$eval('[role="log"] > div', element => element.scrollTop), lessonPosition);

		await page.$eval('[data-testid="thinking-field"] [data-file-path-input]', element => {
			element.textContent = 'My reasoning about the available evidence.\n'.repeat(30);
			element.dispatchEvent(new Event('input', { bubbles: true }));
			element.scrollTop = 200;
		});
		await pause(100);
		assert.equal(await visible(), true, 'internal thinking scrolling never hides');
		assert.equal(await page.$eval('[data-testid="thinking-field"] [data-file-path-input]', element => element.scrollHeight > element.clientHeight), true);
		assert.equal(await page.$eval('[aria-label="Submit answer"]', element => { const rect = element.getBoundingClientRect(); return rect.bottom <= 844 && rect.top > 0; }), true);
		await scrollLesson(72); assert.equal(await visible(), true, '72px away remains open');
		await scrollLesson(73); assert.equal(await visible(), false, 'more than 72px hides');
		await scrollLesson(0); assert.equal(await visible(), true);
		await page.focus('[aria-label="Hide answer card"]'); await page.keyboard.press('Enter');
		assert.equal(await visible(), false, 'keyboard grip activation hides without submission');
		assert.equal(await page.evaluate(() => window.cardAnswers.length), 0);
		const hidden = await page.accessibility.snapshot();
		fs.writeFileSync(path.join(output, `hidden-accessibility-${width}.json`), JSON.stringify(hidden, null, 2));
		assert.equal(JSON.stringify(hidden).includes('Hide answer card'), false, 'hidden card absent from accessibility tree');
		await scrollLesson(0); assert.equal(await visible(), false, 'grip dismissal at bottom stays hidden');
		await scrollLesson(100); await scrollLesson(0); assert.equal(await visible(), true);
		await page.screenshot({ path: path.join(output, `long-${width}.png`) });
		results.push(`${width}x844: predictions, long internal/edge scrolling, pinned footer, 70% cap, no horizontal overflow, exact lesson threshold, keyboard dismissal, hidden accessibility and leave/return reopening`);
	}

	await load();
	await page.mouse.move(150, 100); await page.mouse.wheel({ deltaY: -200 });
	await page.waitForFunction(() => document.querySelector('[data-testid="question-dock"]')?.getBoundingClientRect().height === 0);
	await scrollLesson(0); assert.equal(await visible(), true);
	const unknown = await page.$('button[aria-pressed]');
	assert.equal(await unknown.evaluate(element => Boolean(element.closest('[aria-label="Answer choices"]'))), false);
	await unknown.click();
	assert.equal(await page.$eval('[aria-label="Selected answer"]', element => element.textContent), "Selected: I don't know");
	await page.click('[aria-label="Submit answer"]'); await page.waitForFunction(() => window.cardAnswers.length === 1);
	assert.equal(await page.evaluate(() => window.cardAnswers[0].dontKnow), true);
	assert.equal(await page.evaluate(() => window.cardAnswers[0].confidence), undefined);
	results.push('Native lesson wheel hides; directly available unknown is outside carousel and submits without confidence');
	await load(390, '?check');
	assert.equal(await visible(), false, 'check stays behind reveal gate');
	assert.equal(await page.$('[aria-label="Hide answer card"]') !== null, true, 'form remains mounted behind reveal');
	await page.type('[data-testid="reading-thinking-field"] [data-file-path-input]', 'Reading channel');
	await page.click('[data-testid="teach-check-reveal"]');
	await page.waitForSelector('[aria-label="Hide answer card"]', { visible: true });
	assert.equal(await visible(), true);
	assert.equal(await page.$eval('[data-testid="thinking-field"] [data-file-path-input]', element => element.textContent), '', 'reading thinking is not answer thinking');
	await page.click('[role="radio"]'); await page.type('[data-testid="thinking-field"] [data-file-path-input]', 'Answer channel');
	await page.click('[aria-label="Submit answer"]');
	await page.waitForFunction(() => window.cardAnswers.length === 1);
	assert.equal(await page.evaluate(() => window.cardAnswers[0].thinking), 'Answer channel');
	results.push('Check reveal opens full card; distinct reading/answer thinking; one explicit real-form submission');
	await load(390, '?preference');
	assert.equal(await page.$('[data-confidence-trigger]'), null);
	await page.click('[role="radio"]'); await page.click('[aria-label="Next answer"]');
	await page.waitForFunction(() => document.querySelector('[aria-label="Answer position"]')?.textContent === '2 / 3');
	assert.equal(await page.$$eval('[role="radio"][aria-checked="true"]', elements => elements.length), 1);
	await page.type('[data-testid="other-option"] [data-file-path-input]', 'My own preference');
	await page.click('[aria-label="Submit answer"]'); await page.waitForFunction(() => window.cardAnswers.length === 1);
	assert.equal(await page.evaluate(() => window.cardAnswers[0].other), 'My own preference');
	results.push('Preference single-select: independent carousel, retained Other input and one-step submission without confidence');
	await load(390, '?multi');
	assert.equal(await page.$('[aria-label="Next answer"]'), null, 'multi-select retains its full checkbox controls');
	await page.click('[role="checkbox"]');
	await page.click('[aria-label="Submit answer"]'); await page.waitForFunction(() => window.cardAnswers.length === 1);
	results.push('Graded multi-select retains checkboxes and compatible confidence/submission footer');
	for (const [width, electron] of [[768, false], [1024, false], [390, true]]) {
		await load(width, '', electron);
		assert.equal(await page.$('[aria-label="Hide answer card"]'), null);
		assert.notEqual(await page.$('[aria-label="Increase confidence"]'), null);
		assert.equal(await page.$('[aria-label="Next answer"]'), null);
		await page.click('[role="radio"]'); await page.click('[aria-label="Submit answer"]');
		await page.waitForFunction(() => window.cardAnswers.length === 1);
		results.push(`${width}px ${electron ? 'Electron user agent' : 'desktop'}: original controls, no grip/carousel, one-step submission`);
	}
	assert.deepEqual(errors, []);

} finally {
	fs.writeFileSync(path.join(output, "results.json"), JSON.stringify({ results, errors, limits: ["Real DockOverlay/QuestionDock fixture, not full app or physical keyboard/IME proof", "No application server or saved learner data used"] }, null, 2));
	await browser.close();
}
console.log(JSON.stringify(results, null, 2));
