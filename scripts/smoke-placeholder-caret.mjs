/** Real PathInput + app stylesheet in Firefox/Chromium (not a simulated Selection).
 * Start the app (scratch profile recommended), then: node scripts/smoke-placeholder-caret.mjs
 * Optional: LH_SMOKE_ORIGIN, FIREFOX_PATH, and CHROME_PATH. Never sends user input to an API.
 */
import assert from "node:assert/strict";
import { build } from "esbuild";
import puppeteer from "puppeteer-core";
import sharp from "sharp";

const origin = process.env.LH_SMOKE_ORIGIN || "http://localhost:3106";
const bundle = await build({
	stdin: {
		contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import {PathInput} from './components/path-input';
		function Fixture(){const [value,setValue]=React.useState(''); return <PathInput autoFocus value={value} onValueChange={setValue} placeholder="Why this answer? Whatever comes to mind." className="lh-input px-2.5 py-2"/>}
		const host=document.createElement('div'); host.id='caret-smoke'; host.style='position:fixed;z-index:9999;top:100px;left:20px;width:300px;background:var(--background)'; document.body.append(host); createRoot(host).render(<Fixture/>);`,
		resolveDir: process.cwd(), loader: "tsx",
	},
	// The core barrel also exports Node-only coverage helpers. They are not used
	// by PathInput; mark that unused import side-effect-free for this browser bundle.
	plugins: [{ name: "unused-node-exports", setup(builder) { builder.onResolve({ filter: /^node:crypto$/ }, () => ({ path: "node:crypto", external: true, sideEffects: false })); } }],
	bundle: true, write: false, platform: "browser", format: "iife", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' },
});
const browser = await puppeteer.launch({ browser: process.env.FIREFOX_PATH ? "firefox" : "chrome", executablePath: process.env.FIREFOX_PATH || process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
try {
	const page = await browser.newPage();
	page.on("pageerror", error => console.error(error.message));
	for (const width of [360, 1280]) {
		await page.setViewport({ width, height: 760, deviceScaleFactor: 1 });
		await page.goto(origin + "/", { waitUntil: "domcontentloaded" });
		await page.addScriptTag({ content: bundle.outputFiles[0].text });
		await page.waitForSelector('#caret-smoke [data-file-path-input]');
		await page.evaluate(() => document.fonts.ready);
		// Red is instrumentation only: it isolates actual painted caret pixels.
		await page.addStyleTag({ content: '#caret-smoke [contenteditable] { caret-color: rgb(255,0,0) !important; caret-animation: manual; }' });
		const field = await page.$('#caret-smoke [data-file-path-input]');
		await field.focus();
		const geometry = await field.evaluate(element => {
			const box = element.getBoundingClientRect();
			return { left: box.left, top: box.top, width: box.width, height: box.height, textStart: parseFloat(getComputedStyle(element).paddingLeft), textTop: parseFloat(getComputedStyle(element).paddingTop), lineHeight: parseFloat(getComputedStyle(element).lineHeight), value: element.textContent };
		});
		// Firefox's screenshot API omits the blinking caret, but its native
		// collapsed Range reports the actual layout location, including ::before.
		const nativeCaret = process.env.FIREFOX_PATH ? await field.evaluate(element => {
			const rect = getSelection().getRangeAt(0).getBoundingClientRect();
			const box = element.getBoundingClientRect();
			return { x: rect.x - box.x, y: rect.y - box.y };
		}) : null;
		let caretX = nativeCaret?.x;
		let caretY = nativeCaret?.y;
		for (let attempt = 0; attempt < 8 && caretX === undefined; attempt++) {
			const png = await page.screenshot({ clip: { x: geometry.left, y: geometry.top, width: geometry.width, height: geometry.height } });
			const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
			for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
				const i = (y * info.width + x) * info.channels;
				if (data[i] > 200 && data[i + 1] < 60 && data[i + 2] < 60) { caretX = Math.min(caretX ?? x, x); caretY = Math.min(caretY ?? y, y); }
			}
			if (caretX === undefined) await new Promise(resolve => setTimeout(resolve, 100));
		}
		assert.equal(geometry.value, "", "placeholder must never become editor content");
		assert.notEqual(caretX, undefined, "must observe the actual painted caret");
		console.log(`${width}px: empty caret x=${caretX}; y=${caretY}; text start=${geometry.textStart}; height=${geometry.height}`);
		assert.ok(Math.abs(caretX - geometry.textStart) <= 2, `empty caret is after the placeholder, not at text start (${caretX} vs ${geometry.textStart})`);
		assert.ok(caretY <= geometry.textTop + geometry.lineHeight, "empty caret must be on the first line, not after a wrapped placeholder");
		await field.type("x");
		assert.equal(await field.evaluate(element => element.textContent), "x");
		// Full native deletion/IME/history contracts live in path-input tests.
	}
	console.log("PASS: real placeholder caret at mobile/desktop widths; typing remains lossless");
} finally { await browser.close(); }
