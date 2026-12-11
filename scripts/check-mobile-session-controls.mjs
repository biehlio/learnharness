// Real-component browser fixture; no application server, saved session, or live model.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
const require = createRequire(import.meta.url);
const output = path.resolve(process.env.CONTROLS_EVIDENCE_DIR ?? "/tmp/issue-62/browser");
fs.mkdirSync(output, { recursive: true });
const { build } = require("esbuild");
const tailwindRequire = createRequire(require.resolve("@tailwindcss/postcss"));
const { compile } = tailwindRequire("@tailwindcss/node");
const bundle = await build({ entryPoints: ["tests/fixtures/mobile-session-controls.tsx"], bundle: true, write: false,
	format: "iife", platform: "browser", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
	plugins: [{ name: "unused-node-crypto", setup(builder) { builder.onResolve({ filter: /^node:crypto$/ }, () => ({ path: "node:crypto", external: true, sideEffects: false })); } }],
});
fs.writeFileSync(path.join(output, "browser.js"), bundle.outputFiles[0].text);
const compiler = await compile(fs.readFileSync("app/globals.css", "utf8"), { base: path.resolve("app"), onDependency() {} });
const candidates = new Set();
for (const file of ["components/chat.tsx", "components/mobile-session-controls.tsx", "components/plan-block.tsx", "components/plugin-chrome.tsx", "components/extraction-coverage.tsx", "components/top-bar.tsx", "components/phase-divider.tsx", "components/question-dock.tsx", "components/question-choices.tsx", "components/confidence-submit.tsx", "components/ui/button.tsx", "components/ai-elements/conversation.tsx", "components/stats-bar.tsx", "components/path-input.tsx"]) {
	for (const word of (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "").split(/[\s"'`]+/)) candidates.add(word);
}
fs.writeFileSync(path.join(output, "browser.html"), `<!doctype html><html lang="en" class="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${compiler.build([...candidates])}</style></head><body><div id="root"></div><script src="browser.js"></script></body></html>`);
const puppeteer = require("puppeteer-core");
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true,
	userDataDir: path.join(output, "chrome-profile"), args: ["--no-first-run"] });
const results = [], errors = [];
const pause = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
try {
 const page = await browser.newPage();
 page.on('pageerror', error => errors.push(String(error)));
 const load = async (width = 390, query = '', electron = false) => {
  if (page.url().startsWith('file:')) await page.evaluate(() => sessionStorage.clear());
  await page.setUserAgent(electron ? 'Mozilla/5.0 Electron/44.9.3' : 'Mozilla/5.0 Chrome/131 Mobile');
  await page.setViewport({ width, height: 844, isMobile: width < 768, hasTouch: width < 768 });
  await page.goto(pathToFileURL(path.join(output, 'browser.html')).href + query);
  await page.waitForSelector('[data-testid="question-dock"]');
  await pause(500);
 };
 const trigger = 'button[aria-label="Session controls"]';
 const dialog = '[role="dialog"][aria-label="Session controls"]';
 const sheet = '[data-testid="mobile-session-controls"]';
 const card = '[data-testid="question-dock"]';
 const visibleCard = () => page.$eval(card, element => element.getBoundingClientRect().height > 0);
 const button = text => page.evaluateHandle((selector, text) => Array.from(document.querySelector(selector).querySelectorAll('button')).find(element => element.textContent.trim() === text), sheet, text);
 const clickLabel = async text => { const handle = await button(text); assert.ok(handle.asElement(), `missing labeled control: ${text}`); await handle.asElement().click(); await handle.dispose(); await pause(100); };
 const scrollLesson = async distance => { await page.$eval('[role="log"] > div', (element, distance) => { element.scrollTop = element.scrollHeight - element.clientHeight - distance; }, distance); await pause(150); };
 const open = async () => { await page.focus(trigger); await page.keyboard.press('Enter'); await page.waitForSelector(dialog, { visible: true }); await pause(100); };
 const close = async () => { await page.click('[aria-label="Close session controls"]'); await page.waitForFunction(selector => !document.querySelector(selector), {}, dialog); await pause(100); };
 const assertFocused = async name => assert.equal(await page.evaluate(() => {
  const element = document.activeElement;
  return element?.getAttribute('aria-label') ?? element?.textContent.trim();
 }), name, 'keyboard focus must reach the named control');
 const tab = async (name, backwards = false) => {
  if (backwards) await page.keyboard.down('Shift');
  await page.keyboard.press('Tab');
  if (backwards) await page.keyboard.up('Shift');
  await assertFocused(name);
 };
 const assertBounds = async width => {
  const bounds = await page.$eval(sheet, element => { const r = element.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, scrollWidth: element.scrollWidth, width: element.clientWidth }; });
  assert.ok(bounds.left >= 0 && bounds.right <= width && bounds.top >= 0 && bounds.bottom <= 844, JSON.stringify(bounds));
  assert.ok(bounds.scrollWidth <= bounds.width, `sheet must not overflow horizontally: ${JSON.stringify(bounds)}`);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
 };
 for (const width of [390, 320, 767]) {
  await load(width);
  assert.notEqual(await page.$(trigger), null, 'phone header must have one named overflow button');
  assert.equal(await page.$$eval('header [data-testid="plan-chip"]', elements => elements.length), 0);
  assert.equal(await page.$$eval('header [data-testid="coverage-ring"]', elements => elements.length), 0);
  assert.equal(await page.$$eval('header [data-testid="phase-chip"]', elements => elements.length), 0);
  assert.equal(await page.$$eval('header [data-plugin-action]', elements => elements.length), 0);
  await page.waitForSelector('[aria-label="Hide answer card"]', { visible: true });
  await page.click('[role="radio"]');
  const selected = await page.$eval('[aria-label="Selected answer"]', element => element.textContent);
  await page.click('[aria-label="Next answer"]');
  await page.type('[data-testid="thinking-field"] [data-file-path-input]', 'Retained while inspecting session controls');
  await page.focus('[data-confidence-trigger]'); await page.keyboard.press('Enter');
  await page.waitForSelector('[role="slider"]'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter');
  // Confidence returns focus in requestAnimationFrame; do not race that return.
  await page.waitForFunction(() => !document.querySelector('[data-testid="confidence-popup"]') && document.activeElement?.hasAttribute('data-confidence-trigger'));
  await open();
  assert.equal(await page.$eval(trigger, element => element.getAttribute('aria-expanded')), 'true');
  assert.equal(await visibleCard(), false, 'controls suspend the visible answer card');
  assert.equal(await page.$eval(card, element => Boolean(element.closest('[inert]'))), true);
  assert.equal(await page.$eval(dialog, element => element.contains(document.activeElement)), true, 'initial focus stays in sheet');
  const snapshot = await page.accessibility.snapshot({ root: await page.$(dialog) });
  fs.writeFileSync(path.join(output, `controls-accessibility-${width}.json`), JSON.stringify(snapshot, null, 2));
  assert.equal(JSON.stringify(snapshot).includes('PROBING'), true, 'lesson phase value is available to assistive technology');
  assert.equal(JSON.stringify(snapshot).includes('Hide answer card'), false);
  assert.equal(await page.$eval('[aria-label="Unavailable action"]', element => element.disabled), true);
  assert.equal(await page.$$eval('[aria-label="Unplaced action"]', elements => elements.length), 0);
  await tab('Close session controls');
  await tab('Plan');
  await tab('Inspect pending draft');
  await tab('Extraction coverage'); // Disabled action is skipped.
  await tab('Close session controls'); // Forward wrap.
  await tab('Extraction coverage', true); // Backward wrap.
  await tab('Inspect pending draft', true);
  await tab('Plan', true);
  // A temporarily inert plugin control must not become a keyboard stop.
  await page.$eval('[aria-label="Inspect pending draft"]', element => { element.inert = true; });
  await tab('Extraction coverage');
  await page.$eval('[aria-label="Inspect pending draft"]', element => { element.inert = false; });
  await page.waitForSelector('[aria-label="Inspect pending draft"]');
  await page.click('[aria-label="Inspect pending draft"]');
  await page.waitForFunction(() => window.controlsRuns.length === 1);
  const captured = await page.evaluate(() => window.controlsRuns[0]);
  assert.equal(captured.placement, 'top-bar'); assert.equal(captured.surface, 'session'); assert.equal(captured.kind, 'teaching');
  assert.equal(captured.input.type, 'answer');
  assert.equal(captured.input.draft.thinking, 'Retained while inspecting session controls');
  assert.equal(captured.input.draft.confidence, 70);
  assert.equal(captured.input.draft.values.length, 1);
  await assertBounds(width);
  await clickLabel('Plan');
  assert.equal(await page.$$eval('[role="dialog"]', elements => elements.length), 1);
  assert.equal(await page.$eval('[data-testid="plan-popup"]', element => Boolean(element.closest('[data-testid="mobile-session-controls"]'))), true);
  assert.equal(await page.$$eval('[data-testid="plan-popup-close"]', elements => elements.length), 0);
  assert.equal(await page.$eval(sheet, element => element.textContent.includes('Your place in the lesson')), true);
  await assertBounds(width);
  await page.screenshot({ path: path.join(output, `plan-${width}.png`) });
  await tab('Back'); await page.keyboard.press('Enter'); await pause(100);
  assert.equal(await page.$$eval('[data-testid="plan-popup"]', elements => elements.length), 0);
  await clickLabel('Extraction coverage');
  assert.equal(await page.$$eval('[data-testid="coverage-ring-popover"]', elements => elements.length), 0);
  assert.equal(await page.$eval(sheet, element => element.textContent.includes('512 tokens') && element.textContent.includes('Chunk threshold')), true);
  assert.equal(await page.$$eval('[role="dialog"]', elements => elements.length), 1);
  await assertBounds(width);
  await tab('Back');
  await tab('Close session controls');
  await tab('Back'); // Hidden list controls are excluded on detail pages.
  await tab('Close session controls', true);
  await tab('Back', true);
  await page.keyboard.press('Enter'); await pause(100);
  // Tab and Shift+Tab stay within the modal rather than reaching the inert answer/header.
  await page.focus('[aria-label="Close session controls"]');
  for (let index = 0; index < 10; index++) {
   await page.keyboard.press('Tab');
   assert.equal(await page.$eval(dialog, element => element.contains(document.activeElement)), true);
  }
  for (let index = 0; index < 10; index++) {
   await page.keyboard.down('Shift'); await page.keyboard.press('Tab'); await page.keyboard.up('Shift');
   assert.equal(await page.$eval(dialog, element => element.contains(document.activeElement)), true);
  }
  // Scroll notifications during suspension must not change prior visibility.
  await scrollLesson(150);
  await close();
  assert.equal(await visibleCard(), true);
  assert.equal(await page.$eval(trigger, element => element === document.activeElement), true, 'closing restores opener focus');
  assert.equal(await page.$eval('[aria-label="Selected answer"]', element => element.textContent), selected);
  assert.equal(await page.$eval('[aria-label="Answer position"]', element => element.textContent), '2 / 3');
  assert.equal(await page.$eval('[data-testid="thinking-field"] [data-file-path-input]', element => element.textContent), 'Retained while inspecting session controls');
  assert.equal(await page.$eval('[data-confidence-trigger]', element => element.textContent), '70%');
  await scrollLesson(0);
  await page.focus('[data-confidence-trigger]'); await page.keyboard.press('Enter');
  await page.waitForSelector('[data-testid="confidence-popup"]');
  await open();
  assert.equal(await page.$$eval('[data-testid="confidence-popup"]', elements => elements.length), 0, 'controls must also suspend a portaled confidence popup');
  await close();
  await page.keyboard.press('Escape'); await pause(100);
  await page.focus('[aria-label="Hide answer card"]'); await page.keyboard.press('Enter');
  assert.equal(await visibleCard(), false);
  await open(); await scrollLesson(150); await scrollLesson(0);
  await page.keyboard.press('Escape'); await pause(150);
  assert.equal(await page.$$eval(dialog, elements => elements.length), 0);
  assert.equal(await visibleCard(), false, 'previously hidden card stays hidden even after sheet scroll notifications');
  await scrollLesson(150); await scrollLesson(0);
  assert.equal(await visibleCard(), true);
  assert.equal(await page.$eval('[aria-label="Answer position"]', element => element.textContent), '2 / 3');
  await page.click('[data-testid="plan-block-full"]'); await page.waitForSelector(dialog);
  assert.notEqual(await page.$(`${sheet} [data-testid="plan-popup"]`), null, 'transcript plan access uses same sheet');
  await close();
  await open();
  await page.screenshot({ path: path.join(output, `controls-${width}.png`) });
  // Keep emulation flags constant: changing isMobile can reload instead of resize.
  let navigations = 0;
  const onNavigation = frame => { if (frame === page.mainFrame()) navigations++; };
  page.on('framenavigated', onNavigation);
  // Widen with a pending draft: no stranded modal and no duplicate answer forms.
  await page.setViewport({ width: 1024, height: 844, isMobile: true, hasTouch: true }); await pause(300);
  assert.equal(await page.$$eval(dialog, elements => elements.length), 0); assert.equal(await page.$$eval(trigger, elements => elements.length), 0);
  assert.equal(await page.$$eval('[data-testid="question-dock"]', elements => elements.length), 1);
  await page.setViewport({ width, height: 844, isMobile: true, hasTouch: true }); await pause(300);
  assert.equal(navigations, 0, 'responsive transitions must not reload the fixture');
  page.off('framenavigated', onNavigation);
  assert.equal(await page.$eval('[data-testid="thinking-field"] [data-file-path-input]', element => element.textContent), 'Retained while inspecting session controls');
  results.push(`${width}x844: one named header control; visible/hidden answer coordination; retained selection, thinking, 70% confidence and last browsing position; Plan/coverage detail+Back in one modal; plugin captured current draft, disabled/unplaced guards; actual forward/backward focus cycling, wrapping, hidden/disabled/inert exclusions, keyboard detail/back, escape/return; bounds/overflow; responsive pending draft`);
 }
 for (const [query, absent] of [['?no-plan', 'Plan'], ['?graph-off', 'Extraction coverage'], ['?practice', 'Extraction coverage']]) {
  await load(390, query); await open();
  const handle = await button(absent); assert.equal(handle.asElement(), null); await handle.dispose();
  if (query === '?practice') {
   assert.equal(await page.$$eval('[aria-label="Inspect pending draft"]', elements => elements.length), 0, 'teaching-only plugin placement is absent in Practice');
   assert.equal(await page.$eval(sheet, element => element.textContent.includes('Practice')), true);
  }
  await close(); results.push(`${query}: existing applicability retained`);
 }
 for (const [width, electron] of [[768, false], [1024, false], [390, true]]) {
  await load(width, '', electron);
  assert.equal(await page.$$eval(trigger, elements => elements.length), 0);
  assert.notEqual(await page.$('header [data-testid="plan-chip"]'), null);
  assert.notEqual(await page.$('header [data-testid="coverage-ring"]'), null);
  assert.notEqual(await page.$('header [data-testid="phase-chip"]'), null);
  assert.notEqual(await page.$('header [data-testid="plugin-top-bar-actions"]'), null);
  await page.click('[data-testid="plan-chip"]'); await page.waitForSelector('[data-testid="plan-popup"]');
  assert.equal(await page.$$eval(dialog, elements => elements.length), 0);
  assert.equal(await page.$eval('[data-testid="plan-popup"]', element => element.textContent.includes('Your place in the lesson')), true);
  await page.keyboard.press('Escape'); await pause(150);
  assert.equal(await page.$$eval('[data-testid="plan-popup"]', elements => elements.length), 0);
  results.push(`${width}px ${electron ? 'Electron UA' : 'desktop'}: original header and standalone plan popup/escape retained`);
 }
 assert.deepEqual(errors, []);
} finally {
 fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ results, errors, limits: ['Real Chat/HostDialog with synthetic transports and plugin, file:// not a full-app or physical-device check', 'No application server, real environment secrets or saved learner data used'] }, null, 2));
 await browser.close();
}
console.log(JSON.stringify(results, null, 2));
