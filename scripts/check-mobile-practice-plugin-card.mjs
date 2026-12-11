// Real-component browser fixture; no application server, saved session, or live model.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
const require = createRequire(import.meta.url);
const output = path.resolve(process.env.PRACTICE_CARD_EVIDENCE_DIR ?? "/tmp/issue-60/browser");
fs.mkdirSync(output, { recursive: true });
const { build } = require("esbuild");
const tailwindRequire = createRequire(require.resolve("@tailwindcss/postcss"));
const { compile } = tailwindRequire("@tailwindcss/node");
const bundle = await build({ entryPoints: ["tests/fixtures/mobile-practice-plugin-card.tsx"], bundle: true, write: false,
	format: "iife", platform: "browser", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
	plugins: [{ name: "unused-node-crypto", setup(builder) { builder.onResolve({ filter: /^node:crypto$/ }, () => ({ path: "node:crypto", external: true, sideEffects: false })); } }],
});
fs.writeFileSync(path.join(output, "browser.js"), bundle.outputFiles[0].text);
const compiler = await compile(fs.readFileSync("app/globals.css", "utf8"), { base: path.resolve("app"), onDependency() {} });
const candidates = new Set();
for (const file of ["components/chat.tsx", "components/question-dock.tsx", "components/mobile-session.tsx", "components/practice-dock.tsx", "components/plugin-question-dock.tsx", "components/plugin-problem-dock.tsx", "components/question-choices.tsx", "components/confidence-submit.tsx", "components/ui/button.tsx", "components/ai-elements/conversation.tsx", "components/stats-bar.tsx", "components/path-input.tsx"]) {
	for (const word of fs.readFileSync(file, "utf8").split(/[\s"'`]+/)) candidates.add(word);
}
fs.writeFileSync(path.join(output, "browser.html"), `<!doctype html><html lang="en" class="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${compiler.build([...candidates])}</style></head><body><div id="root"></div><script src="browser.js"></script></body></html>`);
const puppeteer = require("puppeteer-core");
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true,
	userDataDir: path.join(output, "chrome-profile"), args: ["--no-first-run"] });
const results = [], errors = [];
const pause = (ms = 100) => new Promise(resolve => setTimeout(resolve, ms));
try {
 const page = await browser.newPage();
 page.on("pageerror", error => errors.push(String(error)));
 const url = pathToFileURL(path.join(output, "browser.html")).href;
 const load = async (flow, width = 390, extra = '', electron = false) => {
  await page.setUserAgent(electron ? 'Mozilla/5.0 Electron/44.9.3' : 'Mozilla/5.0 Chrome/131 Mobile');
  await page.setViewport({ width, height: 844, isMobile: width < 768, hasTouch: width < 768 });
  await page.goto(url + `?flow=${flow}${extra}`);
  await page.waitForSelector(flow === 'question' ? '[data-testid="plugin-question-dock"]' : '[data-testid="practice-dock"]');
  if (flow !== 'practice' && !extra.includes('check')) await page.waitForSelector('[data-structured-editor]:enabled');
  await pause(400);
 };
 const dock = flow => flow === 'question' ? '[data-testid="plugin-question-dock"]' : '[data-testid="practice-dock"]';
 const thinking = flow => `${flow === 'question' ? '[data-testid="thinking-field"]' : '[data-testid="practice-thinking-field"]'} [data-file-path-input]`;
 const submit = flow => flow === 'question' ? 'button[type="submit"]' : '[data-testid="practice-send"]';
 const shown = flow => page.$eval(dock(flow), element => element.getBoundingClientRect().height > 0);
 const scrollLesson = async distance => { await page.evaluate(distance => { const scroll = document.querySelector('[role="log"] > div'); scroll.scrollTop = scroll.scrollHeight - scroll.clientHeight - distance; }, distance); await pause(); };
 const setThinking = async (flow, text) => { await page.$eval(thinking(flow), (element, text) => { element.textContent = text; element.dispatchEvent(new Event('input', { bubbles: true })); }, text); await pause(); };
 const gripDrag = async distance => {
  const { x, y } = await page.$eval('[aria-label="Hide answer card"]', element => { const rect = element.getBoundingClientRect(); return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }; });
  const cdp = await page.createCDPSession();
  try {
   await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
   await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + distance }] });
   await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally { await cdp.detach(); }
  await pause();
 };
 for (const flow of ['practice', 'question', 'problem']) {
  for (const width of [390, 320, 767]) {
   await load(flow, width, '&long');
   assert.equal(await shown(flow), true, `${flow} opens immediately`);
   assert.equal(await page.$eval('[aria-label="Hide answer card"]', el => el.textContent), '');
   assert.equal(await page.$('[data-confidence-trigger]'), null);
   assert.equal(await page.$('[aria-label="Next answer"]'), null);
   assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${flow}: no overflow`);
   const shellHeight = await page.$eval('[data-attachment-composer]', el => el.getBoundingClientRect().height);
   assert.ok(shellHeight <= 844 * .7 + 1, `${flow}: 70% cap (${shellHeight})`);
   const body = `${dock(flow)} [data-dock-scroll-area]`;
   assert.equal(await page.$eval(body, el => el.scrollHeight > el.clientHeight), true, `${flow}: long content scrolls internally`);
   const lessonTop = await page.$eval('[role="log"] > div', el => el.scrollTop);
   await page.$eval(body, el => { el.scrollTop = el.scrollHeight; }); await pause();
   const point = await page.$eval(body, el => { const r = el.getBoundingClientRect(); return { x: r.x + 30, y: r.y + 30 }; });
   await page.mouse.move(point.x, point.y); await page.mouse.wheel({ deltaY: 10000 }); await pause();
   assert.equal(await shown(flow), true);
   assert.equal(await page.$eval('[role="log"] > div', el => el.scrollTop), lessonTop, `${flow}: internal edge scrolling does not move lesson`);
   if (flow !== 'practice') {
    await page.$eval('[data-structured-editor]', el => { el.value = 'retained code\n'.repeat(40); el.dispatchEvent(new Event('input', { bubbles: true })); el.scrollTop = 170; });
   }
   await setThinking(flow, 'Retained reasoning about the invariant.\n'.repeat(20));
   await page.$eval(thinking(flow), el => { el.scrollTop = 100; });
   assert.equal(await shown(flow), true);
   const before = await page.$eval(submit(flow), el => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; });
   assert.ok(before.top > 0 && before.bottom <= 844, `${flow}: pinned submit`);
   await gripDrag(71); assert.equal(await shown(flow), true);
   await gripDrag(72); assert.equal(await shown(flow), false, `${flow}: 72px grip hides`);
   assert.equal(await page.$('[data-testid="practice-dock-bar"], [data-testid="question-dock-bar"]'), null, `${flow}: no minimized affordance`);
   assert.equal(await page.evaluate(() => window.practiceCard.inputs.length), 0);
   if (flow !== 'practice') {
    assert.equal(await page.evaluate(() => window.practiceCard.active), false, `${flow}: hidden editor inactive`);
    assert.equal(await page.$eval('[data-structured-editor]', el => { el.focus(); return document.activeElement === el; }), false, `${flow}: hidden editor cannot focus`);
   }
   const snapshot = await page.accessibility.snapshot();
   assert.equal(JSON.stringify(snapshot).includes('Hide answer card'), false);
   await scrollLesson(0); assert.equal(await shown(flow), false, 'must leave bottom before reopening');
   await scrollLesson(100); await scrollLesson(0); assert.equal(await shown(flow), true);
   assert.equal(await page.$eval(thinking(flow), el => el.textContent), 'Retained reasoning about the invariant.\n'.repeat(20));
   assert.equal(await page.$eval(body, el => el.scrollTop > 0), true, 'body position retained');
   if (flow !== 'practice') {
    assert.equal(await page.evaluate(() => window.practiceCard.mounts), 1, 'same editor generation');
    assert.equal(await page.$eval('[data-structured-editor]', el => el.scrollTop), 170, 'custom editor position retained');
   }
   await scrollLesson(72); assert.equal(await shown(flow), true);
   await scrollLesson(73); assert.equal(await shown(flow), false);
   await scrollLesson(0); assert.equal(await shown(flow), true);
   await page.evaluate(() => { Object.defineProperty(visualViewport, 'height', { configurable: true, get: () => 400 }); visualViewport.dispatchEvent(new Event('resize')); }); await pause();
   const bounds = await page.$eval('[data-attachment-composer]', el => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; });
   assert.ok(bounds.top >= 0 && bounds.bottom <= 400, `${flow}: keyboard-bound layout ${JSON.stringify(bounds)}`);
   assert.equal(await page.$eval(submit(flow), el => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= 400; }), true);
   await page.screenshot({ path: path.join(output, `${flow}-${width}.png`) });
   await page.click(submit(flow)); await page.waitForFunction(() => window.practiceCard.inputs.length === 1);
   const captured = await page.evaluate(() => window.practiceCard.inputs[0]);
   if (flow === 'practice') assert.equal(captured, 'Retained reasoning about the invariant.\n'.repeat(20).trim());
   else {
    assert.equal(captured.type, flow === 'question' ? 'plugin-question-answer' : 'plugin-problem-submission');
    assert.equal(captured.occurrence.messageId, 'pose-0');
    assert.deepEqual(captured[flow === 'question' ? 'answer' : 'submission'], { code: 'retained code\n'.repeat(40), cases: [2, 4] });
    assert.equal(captured.thinking, 'Retained reasoning about the invariant.\n'.repeat(20));
   }
   results.push(`${flow} ${width}x844: long structured/native input, exact grip/lesson thresholds, internal scroll safety, complete hiding, retained draft/editor/scroll, pinned Submit, 70% cap, simulated keyboard bounds, no overflow, one prepared submission`);
  }
 }
 for (const flow of ['practice', 'question', 'problem']) {
  for (const loss of ['refuse', 'cancel', 'stale', 'unavailable', 'hide']) {
   await load(flow); await setThinking(flow, 'Retained after failed preparation');
   await page.evaluate(() => { window.practiceCard.hold = true; });
   await page.click(submit(flow)); await pause();
   assert.equal(await page.$eval(submit(flow), el => el.disabled), true);
   await page.$eval(submit(flow), el => el.click());
   if (loss === 'refuse') await page.evaluate(() => { window.practiceCard.refuse = true; });
   if (loss === 'cancel') await page.evaluate(() => window.practiceCard.cancel());
   if (loss === 'stale') await page.evaluate(() => window.practiceCard.nextOccurrence());
   if (loss === 'unavailable') await page.evaluate(() => window.practiceCard.setAvailable(false));
   if (loss === 'hide') { await page.focus('[aria-label="Hide answer card"]'); await page.keyboard.press('Enter'); }
   await page.evaluate(() => window.practiceCard.release()); await pause(250);
   assert.equal(await page.evaluate(() => window.practiceCard.inputs.length), 0, `${flow} refuses ${loss}`);
   if (loss === 'hide') { await scrollLesson(100); await scrollLesson(0); }
   if (loss === 'unavailable' && flow !== 'practice') {
    assert.match(await page.$eval(dock(flow), el => el.textContent), /unavailable/i);
    assert.equal(await page.$eval(submit(flow), el => el.disabled), true);
   }
   // Changing occurrence intentionally retires a question's old host; it must not
   // deliver that capture. Same-occurrence failures retain and can retry.
   if (loss !== 'stale') {
    assert.equal(await page.$eval(thinking(flow), el => el.textContent), 'Retained after failed preparation');
    if (loss === 'unavailable') await page.evaluate(() => window.practiceCard.setAvailable(true));
    await page.evaluate(() => { window.practiceCard.hold = false; window.practiceCard.refuse = false; }); await pause();
    await page.click(submit(flow)); await page.waitForFunction(() => window.practiceCard.inputs.length === 1);
   }
   results.push(`${flow}: ${loss} during finalization refuses delivery, retains same-occurrence thinking and permits explicit retry`);
  }
 }
 await load('question', 390, '&check');
 assert.equal(await shown('question'), true, 'reveal invitation exists');
 assert.equal(await page.$eval('[aria-label="Hide answer card"]', el => el.getBoundingClientRect().height), 0, 'check form hidden before reveal');
 await page.type('[data-testid="reading-thinking-field"] [data-file-path-input]', 'Reading channel');
 await page.click('[data-testid="teach-check-reveal"]');
 await page.waitForSelector('[data-structured-editor]:enabled');
 await setThinking('question', 'Answer channel'); await page.click(submit('question'));
 await page.waitForFunction(() => window.practiceCard.inputs.length === 1);
 assert.equal(await page.evaluate(() => window.practiceCard.inputs[0].readingThinking), 'Reading channel');
 assert.equal(await page.evaluate(() => window.practiceCard.inputs[0].thinking), 'Answer channel');
 results.push('Plugin check reveal retains separate reading/answer thinking channels');
 for (const flow of ['practice', 'question', 'problem']) for (const [width, electron] of [[768, false], [1024, false], [390, true]]) {
  await load(flow, width, '', electron);
  assert.equal(await page.$('[aria-label="Hide answer card"]'), null);
  await setThinking(flow, 'Wide-layout reasoning'); await page.click(submit(flow));
  await page.waitForFunction(() => window.practiceCard.inputs.length === 1);
  results.push(`${flow} ${width}px ${electron ? 'Electron user agent' : 'desktop'}: existing inputs/submission, no floating-card grip`);
 }
 assert.deepEqual(errors, []);
} finally {
 fs.writeFileSync(path.join(output, "results.json"), JSON.stringify({ results, errors, limits: ['Real registered plugin editors/DockOverlay/shared runner, isolated external transports; not full app canonical server transport', 'Simulated VisualViewport and Electron user agent, not physical keyboard/IME or Electron runtime'] }, null, 2));
 await browser.close();
}
console.log(JSON.stringify(results, null, 2));
