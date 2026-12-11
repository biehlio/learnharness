// Real-component browser fixture; no application server, saved session, or live model.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
const require = createRequire(import.meta.url);
const output = path.resolve(process.env.DRAFT_EVIDENCE_DIR ?? "/tmp/issue-61/browser");
fs.mkdirSync(output, { recursive: true });
const { build } = require("esbuild");
const tailwindRequire = createRequire(require.resolve("@tailwindcss/postcss"));
const { compile } = tailwindRequire("@tailwindcss/node");
for (const flow of ["learn", "plugin"]) {
const bundle = await build({ entryPoints: [flow === "learn" ? "tests/fixtures/mobile-learn-card.tsx" : "tests/fixtures/mobile-practice-plugin-card.tsx"], bundle: true, write: false,
	format: "iife", platform: "browser", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
	plugins: [{ name: "unused-node-crypto", setup(builder) { builder.onResolve({ filter: /^node:crypto$/ }, () => ({ path: "node:crypto", external: true, sideEffects: false })); } }],
});
fs.writeFileSync(path.join(output, `${flow}.js`), bundle.outputFiles[0].text);
}
const compiler = await compile(fs.readFileSync("app/globals.css", "utf8"), { base: path.resolve("app"), onDependency() {} });
const candidates = new Set();
for (const file of ["components/chat.tsx", "components/question-dock.tsx", "components/mobile-session.tsx", "components/practice-dock.tsx", "components/plugin-question-dock.tsx", "components/plugin-problem-dock.tsx", "components/question-choices.tsx", "components/confidence-submit.tsx", "components/ui/button.tsx", "components/ai-elements/conversation.tsx", "components/stats-bar.tsx", "components/path-input.tsx"]) {
	for (const word of fs.readFileSync(file, "utf8").split(/[\s"'`]+/)) candidates.add(word);
}
for (const flow of ["learn", "plugin"]) fs.writeFileSync(path.join(output, `${flow}.html`), `<!doctype html><html lang="en" class="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${compiler.build([...candidates])}</style></head><body><div id="root"></div><script src="${flow}.js"></script></body></html>`);
fs.writeFileSync(path.join(output, "away.html"), '<!doctype html><html lang="en"><title>Away</title><p>Another page in the same tab</p></html>');
const puppeteer = require("puppeteer-core");
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true,
 userDataDir: path.join(output, "chrome-profile"), args: ["--no-first-run"] });
const results = [], errors = [];
const pause = (ms = 200) => new Promise(resolve => setTimeout(resolve, ms));
try {
 const page = await browser.newPage(); page.on("pageerror", error => errors.push(String(error)));
 let navigations = 0; page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations++; });
 // Keep emulation flags constant: Puppeteer otherwise reloads on flag changes,
 // which would not exercise an in-memory desktop→phone transition.
 await page.setViewport({ width: 390, height: 844, isMobile: false, hasTouch: true });
 const url = (flow, extra = '') => pathToFileURL(path.join(output, flow === 'learn' ? 'learn.html' : 'plugin.html')).href + `?recovery&flow=${flow}${extra}`;
 const thinking = flow => `${flow === 'learn' || flow === 'question' ? '[data-testid="thinking-field"]' : '[data-testid="practice-thinking-field"]'} [data-file-path-input]`;
 const submit = flow => flow === 'learn' ? '[aria-label="Submit answer"]' : flow === 'question' ? 'button[type="submit"]' : '[data-testid="practice-send"]';
 const ready = async flow => {
  await page.waitForSelector(flow === 'learn' ? '[data-testid="question-dock"]' : flow === 'question' ? '[data-testid="plugin-question-dock"]' : '[data-testid="practice-dock"]');
  if (flow === 'question' || flow === 'problem') await page.waitForSelector('[data-structured-editor]:enabled');
  await pause(350);
 };
 const setThinking = async (flow, text) => { await page.$eval(thinking(flow), (el, text) => { el.textContent = text; el.dispatchEvent(new Event('input', { bubbles: true })); }, text); await pause(); };
 const clear = async flow => { await page.goto(url(flow)); await ready(flow); await page.evaluate(() => sessionStorage.clear()); await page.reload(); await ready(flow); };
 const roundTrip = async flow => { await page.goto(pathToFileURL(path.join(output, 'away.html')).href); await page.goBack(); await page.reload(); await ready(flow); };
 for (const flow of process.env.DRAFT_HANDOVER_ONLY ? [] : ['learn', 'practice', 'question', 'problem']) {
  await clear(flow);
  if (flow === 'learn') {
   await page.click('[role="radio"]'); await page.click('[aria-label="Next answer"]');
   await page.focus('[data-confidence-trigger]'); await page.keyboard.press('Enter'); await page.waitForSelector('[role="slider"]'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter');
  } else if (flow !== 'practice') {
   await page.$eval('[data-structured-editor]', el => { el.value = 'function solve() { return 17; }'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  }
  await setThinking(flow, `${flow} unfinished reasoning`);
  const selected = flow === 'learn' ? await page.$eval('[aria-label="Selected answer"]', el => el.textContent) : null;
  const assertDraft = async () => {
   assert.equal(await page.$eval(thinking(flow), el => el.textContent), `${flow} unfinished reasoning`, `${flow}: thinking recovers`);
   if (flow === 'learn') {
    assert.equal(await page.$eval('[aria-label="Selected answer"]', el => el.textContent), selected);
    assert.equal(await page.$eval('[aria-label="Answer position"]', el => el.textContent), '2 / 3');
    assert.equal(await page.$eval('[data-confidence-trigger]', el => el.textContent), '70%');
    assert.equal(await page.evaluate(() => window.cardAnswers.length), 0);
   } else {
    if (flow !== 'practice') assert.equal(await page.$eval('[data-structured-editor]', el => el.value), 'function solve() { return 17; }');
    assert.equal(await page.evaluate(() => window.practiceCard.posts), 0, 'restoration never submits');
   }
  };
  assert.ok(await page.evaluate(() => sessionStorage.length > 0), 'actual browser tab storage contains the draft');
  await page.reload(); await ready(flow); await assertDraft();
  await roundTrip(flow); await assertDraft();
  await page.click(submit(flow)); await pause(400);
  if (flow === 'learn') assert.equal(await page.evaluate(() => window.cardAnswers.length), 1);
  else {
   assert.equal(await page.evaluate(() => window.practiceCard.posts), 1, `${flow}: one explicit failed POST`);
   const attempted = await page.evaluate(() => window.practiceCard.attempts[0]);
   if (flow === 'practice') assert.equal(attempted.text, 'practice unfinished reasoning');
   else assert.deepEqual(attempted[flow === 'question' ? 'answer' : 'submission'], { code: 'function solve() { return 17; }', cases: [2, 4] });
  }
  await page.reload(); await ready(flow); await assertDraft();
  for (const desktop of ['wide', 'Electron']) {
   await page.setViewport({ width: desktop === 'wide' ? 1024 : 390, height: 844, isMobile: false, hasTouch: true });
   await page.setUserAgent(desktop === 'Electron' ? 'Mozilla/5.0 Electron/44.9.3' : 'Mozilla/5.0 Chrome/131');
   await page.reload(); await ready(flow);
   assert.equal(await page.$eval(thinking(flow), el => el.textContent), '', `${flow}: mobile recovery must not alter ${desktop}`);
   const beforeResize = navigations;
   await page.setViewport({ width: 390, height: 844, isMobile: false, hasTouch: true });
   await page.setUserAgent('Mozilla/5.0 Chrome/131 Mobile');
   if (desktop === 'wide') { await ready(flow); assert.equal(navigations, beforeResize, 'resize must not reload'); await assertDraft(); }
   await page.reload(); await ready(flow); await assertDraft();
  }
  results.push(`${flow}: untouched desktop→phone transition restores saved work; desktop/Electron do not restore mobile work or erase the tab draft`);
  // Current learner edits beat older saved work, but renderer mount defaults do not.
  await page.setViewport({ width: 1024, height: 844, isMobile: false, hasTouch: true }); await page.reload(); await ready(flow);
  await setThinking(flow, `${flow} current desktop edits`);
  if (flow === 'question' || flow === 'problem') await page.$eval('[data-structured-editor]', el => { el.value = 'current desktop code'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.setViewport({ width: 390, height: 844, isMobile: false, hasTouch: true }); await ready(flow);
  assert.equal(await page.$eval(thinking(flow), el => el.textContent), `${flow} current desktop edits`, `${flow}: current edits win on transition`);
  await page.reload(); await ready(flow);
  assert.equal(await page.$eval(thinking(flow), el => el.textContent), `${flow} current desktop edits`, `${flow}: current edits persist after transition`);
  if (flow === 'question' || flow === 'problem') assert.equal(await page.$eval('[data-structured-editor]', el => el.value), 'current desktop code');
  results.push(`${flow}: current edited work wins desktop→phone and persists on reload`);
  if (flow === 'question' || flow === 'problem') {
   await page.setViewport({ width: 1024, height: 844, isMobile: false, hasTouch: true }); await page.reload(); await ready(flow);
   await page.$eval('[data-structured-editor]', el => { el.value = 'editor-only desktop work'; el.dispatchEvent(new Event('input', { bubbles: true })); });
   await page.setViewport({ width: 390, height: 844, isMobile: false, hasTouch: true }); await ready(flow);
   assert.equal(await page.$eval('[data-structured-editor]', el => el.value), 'editor-only desktop work', `${flow}: editor-only edits beat saved work`);
   assert.equal(await page.$eval(thinking(flow), el => el.textContent), '', `${flow}: current edited draft does not inherit older thinking`);
   await page.reload(); await ready(flow);
   assert.equal(await page.$eval('[data-structured-editor]', el => el.value), 'editor-only desktop work');
   results.push(`${flow}: structured editor-only edits win; default mount publications remain untouched`);
   await page.setViewport({ width: 1024, height: 844, isMobile: false, hasTouch: true });
   await page.goto(url(flow, '&empty-publication')); await ready(flow);
   const beforeResize = navigations;
   await page.setViewport({ width: 390, height: 844, isMobile: false, hasTouch: true }); await ready(flow);
   assert.equal(navigations, beforeResize, 'empty-publication resize must not reload');
   assert.equal(await page.$eval('[data-structured-editor]', el => el.value), 'editor-only desktop work', `${flow}: empty initialization must not erase saved work`);
   results.push(`${flow}: empty renderer initialization does not suppress valid saved recovery`);
  }
  await page.screenshot({ path: path.join(output, `${flow}-recovered.png`) });
  results.push(`${flow}: actual same-tab reload and away/back+reload retain ${flow === 'learn' ? 'selection, independent browse position, confidence and answer thinking' : flow === 'practice' ? 'native Practice thinking' : 'structured code/cases and host thinking'}; failed POST retains work; recovery sends nothing`);
  for (const stale of ['session', 'occurrence', 'changed']) {
   // Re-seed the original pending draft before each independent invalidation.
   await page.goto(url(flow)); await ready(flow); await setThinking(flow, `${flow} unfinished reasoning`);
   if (flow === 'question' || flow === 'problem') await page.$eval('[data-structured-editor]', el => { el.value = 'stale structured input'; el.dispatchEvent(new Event('input', { bubbles: true })); });
   await page.goto(url(flow, `&${stale}`)); await ready(flow);
   assert.equal(await page.$eval(thinking(flow), el => el.textContent), '', `${flow}: ${stale} cannot inherit thinking`);
   if (flow === 'learn') assert.equal(await page.$eval('[data-confidence-trigger]', el => el.textContent), '50%');
   else if (flow !== 'practice') assert.notEqual(await page.$eval('[data-structured-editor]', el => el.value), 'stale structured input');
  }
  await page.goto(url(flow)); await ready(flow); await setThinking(flow, 'stale resolved draft');
  await page.goto(url(flow, '&resolved')); await pause(500);
  assert.equal(await page.$(thinking(flow)), null, `${flow}: canonical resolution removes input`);
  await page.goto(url(flow)); await ready(flow);
  assert.equal(await page.$eval(thinking(flow), el => el.textContent), '', `${flow}: resolved storage cannot revive a draft`);
  results.push(`${flow}: different session, reused ID/new occurrence, changed canonical input and resolved/dismissed canonical input invalidate old work`);
 }
 // Both thinking channels recover while the check still obeys its reveal gate.
 for (const flow of process.env.DRAFT_HANDOVER_ONLY ? [] : ['learn', 'question']) {
  await clear(flow); await page.goto(url(flow, '&check')); await pause(500);
  await page.type('[data-testid="reading-thinking-field"] [data-file-path-input]', 'Reading independently');
  await page.click('[data-testid="teach-check-reveal"]'); await pause();
  await setThinking(flow, 'Answer independently');
  await page.reload(); await pause(500);
  assert.equal(await page.$eval('[data-testid="reading-thinking-field"] [data-file-path-input]', el => el.textContent), 'Reading independently');
  await page.click('[data-testid="teach-check-reveal"]'); await pause();
  assert.equal(await page.$eval(thinking(flow), el => el.textContent), 'Answer independently');
  results.push(`${flow}: reading and answer thinking recover independently, with check reveal still required`);
 }
 for (const flow of process.env.DRAFT_HANDOVER_ONLY ? [] : ['question', 'problem']) {
  await clear(flow); await setThinking(flow, 'Unavailable input work');
  await page.goto(url(flow, '&unavailable')); await pause(700);
  assert.equal(await page.$eval(submit(flow), el => el.disabled), true);
  assert.equal(await page.evaluate(() => window.practiceCard.posts), 0);
  results.push(`${flow}: restored data cannot bypass fresh input availability`);
 }
 // The editable problem first arrives through the live SSE tail, not a
 // complete canonical seed. Its work must survive adoption and dictation.
 await page.goto(url('practice', '&handover')); await ready('practice');
 await page.evaluate(() => sessionStorage.clear());
 await page.reload(); await ready('practice');
 await setThinking('practice', 'Base case');
 assert.equal(await page.evaluate(() => window.practiceCard.dictate('before adoption')), true);
 await page.waitForFunction(() => document.querySelector('[data-testid="practice-thinking-field"] [data-file-path-input]')?.textContent === 'Base case before adoption');
 await page.evaluate(() => window.practiceCard.adopt());
 assert.equal(await page.$eval(thinking('practice'), el => el.textContent), 'Base case before adoption');
 assert.equal(await page.evaluate(() => window.practiceCard.dictate('and inductive step')), true);
 await page.waitForFunction(() => document.querySelector('[data-testid="practice-thinking-field"] [data-file-path-input]')?.textContent === 'Base case before adoption and inductive step');
 await page.reload(); await ready('practice');
 assert.equal(await page.$eval(thinking('practice'), el => el.textContent), 'Base case before adoption and inductive step', 'streamed edits and post-adoption dictation recover together');
 assert.equal(await page.evaluate(() => window.practiceCard.posts), 0, 'handover and recovery never submit');
 await page.screenshot({ path: path.join(output, 'practice-handover-recovered.png') });
 results.push('native Practice: streamed clean acknowledgment → typed edit → dictation → canonical adoption → dictation → same-tab reload preserves all work without submission');
 assert.deepEqual(errors, []);
 fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ viewport: '390x844', results, pageErrors: errors, limitations: 'Real components/session hook, browser tab storage, host registration and guarded capture/preparation; external HTTP canonical responses/refusals are fixtures, not a live saved-session backend or physical-device IME.' }, null, 2));
 console.log(JSON.stringify({ results, pageErrors: errors }, null, 2));
} finally { await browser.close(); }
