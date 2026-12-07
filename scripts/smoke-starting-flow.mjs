/** Trusted-key regression for the sessionless starting flow, against a local app.
 * Run: node scripts/smoke-starting-flow.mjs [http://localhost:3000]
 * Intercepts API traffic with synthetic data; never creates a real session or
 * invokes a provider. Use disposable server settings with graph.rendering=false
 * for the Knowledge geometry check. LH_TEST_CHROME selects installed Chrome.
 */
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import puppeteer from "puppeteer-core";

const origin = new URL(process.argv[2] || "http://localhost:3000").origin;
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname));
const model = { id: "fixture", name: "Fixture model", provider: "fixture", input: ["text"], reasoning: true, supportedLevels: ["off", "low"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 8192, maxTokens: 1024 };
const pin = { model: { provider: "fixture", id: "fixture" }, thinkingLevel: "off" };
const catalog = { models: [model], slots: { strong: pin, cheap: pin, vision: pin }, providers: [{ id: "fixture", keyPresent: true }], rolePins: {}, defaults: null };
const proposition = { id: "parity", name: "Parity", statement: "Odd + odd = even.", aliases: [], state: "new", createdAt: "2026-01-01", provenance: [{ chatId: "learn-fixture", messageId: "m1" }] };
const graph = { nodes: [], edges: [], logicalEdges: [], impLinks: [], nodeSessions: {}, clusters: [], propositions: [proposition], chains: [], sessions: { "learn-fixture": "Fixture Learn session" }, fileSources: {} };
let needsSetup = false;
let creations = 0;
const browser = await puppeteer.launch({ executablePath: process.env.LH_TEST_CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true, args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
try {
	const page = await browser.newPage();
	const evidenceDirectory = process.env.LH_TEST_EVIDENCE_DIR;
	if (evidenceDirectory) await mkdir(evidenceDirectory, { recursive: true });
	const screenshot = async name => {
		if (evidenceDirectory) await page.screenshot({ path: path.join(evidenceDirectory, `${name}.png`) });
	};
	await page.evaluateOnNewDocument(() => {
		// Desktop bridge boundary only: exercise the real attachment menu without
		// opening a native chooser or reading any filesystem content.
		window.lh = { getPathForFile: () => "/tmp/fixture.pdf", chooseAttachmentFolder: async () => "/tmp/starting-flow-fixture" };
	});
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	await page.setRequestInterception(true);
	page.on("request", async request => {
		const url = new URL(request.url());
		if (url.origin !== origin) return request.abort();
		const respond = body => request.respond({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
		if (url.pathname === "/api/models") return respond(needsSetup ? { ...catalog, models: [], slots: {}, providers: [] } : catalog);
		if (url.pathname === "/api/settings/models" && request.method() === "PUT") {
			catalog.slots = JSON.parse(request.postData());
			return respond({ settings: { version: 1, models: catalog.slots } });
		}
		if (url.pathname === "/api/settings") return respond({ settings: { version: 1, models: catalog.slots } });
		if (url.pathname === "/api/graph") return respond(graph);
		if (url.pathname === "/api/graph/sources") return respond({ sources: [], organization: { version: 1, folders: [], placements: {} } });
		if (url.pathname === "/api/keys") return respond({ statuses: [], providers: [] });
		if (url.pathname === "/api/stt/token") return request.respond({ status: 503, contentType: "application/json", body: "{}" });
		if (url.pathname === "/api/chats" && request.method() === "POST") {
			creations++;
			return request.respond({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "Synthetic creation refusal" }) });
		}
		if (url.pathname === "/api/chats") return respond({ chats: [] });
		if (url.pathname === "/api/events") return request.respond({ status: 204 });
		if (url.pathname.startsWith("/api/") && request.method() !== "GET") return request.abort();
		return request.continue();
	});
	const focused = selector => page.$eval(selector, element => element === document.activeElement);
	const back = 'button ::-p-text(Back)';
	const tabTo = async selector => {
		for (let i = 0; i < 20; i++) {
			if (await focused(selector)) return;
			await page.keyboard.press("Tab");
		}
		assert.fail(`Tab could not reach ${selector}`);
	};
	const heading = text => page.waitForFunction(text => document.querySelector("h1")?.textContent === text, {}, text);
	const chord = async key => { await page.keyboard.down("Control"); await page.keyboard.press(key); await page.keyboard.up("Control"); };
	for (const width of [1440, 390]) {
		await page.setViewport({ width, height: 900, isMobile: width < 640, hasTouch: width < 640 });
		await page.goto(origin, { waitUntil: "networkidle2" });
		await page.waitForSelector('[data-starting-mode="teach"]');
		await page.keyboard.press("Tab");
		assert.ok(await focused('[data-starting-mode="teach"]'), `${width}px: Tab must reach Learn from outside the starting controls`);
		await page.keyboard.press("Tab");
		assert.ok(await focused('[data-starting-mode="practice"]'), `${width}px: Tab must reach Practice`);
		await page.keyboard.press("Tab");
		assert.ok(await focused('[data-starting-mode="teach"]'), "choices wrap forward");
		await screenshot(`choices-keyboard-${width}`);
		await page.keyboard.press("Enter");
		await heading("New Learn session");
		await page.type('[role="textbox"]', "Keep this opening");
		assert.equal(await page.$('[data-testid="practice-props-chip"]'), null, "Learn has no node picker");
		for (const selector of ['[data-testid="attach-files"]', '[aria-label="Send"]', '[data-testid="dictation-toggle"]', '[data-testid="stats-model"]', '[data-testid="stats-thinking"]', back, '[role="textbox"]']) {
			await page.keyboard.press("Tab");
			assert.ok(await focused(selector), `forward cycle follows visual order: ${selector}`);
		}
		await tabTo(back);
		await page.keyboard.press("Enter");
		await heading("What would you like to do?");
		await tabTo('[data-starting-mode="practice"]');
		await page.keyboard.press("Space");
		await heading("New Practice session");
		assert.equal(await page.$eval('[role="textbox"]', element => element.textContent), "Keep this opening");
		await tabTo('[data-testid="practice-props-chip"]');
		await page.keyboard.press("Space");
		await page.waitForSelector('[data-testid="chain-table-overlay"]');
		await chord("f");
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("Space");
		assert.ok(await page.$eval('[aria-label="Select everything born in Fixture Learn session"]', element => element.checked), "Space selects the arrow-walked source");
		await page.keyboard.press("Tab");
		assert.ok(await page.evaluate(() => !!document.activeElement.closest('[data-testid="chain-table-overlay"]')), "covered starting controls cannot receive Tab");
		await screenshot(`picker-keyboard-${width}`);
		await page.keyboard.press("Escape");
		await page.waitForSelector('[data-testid="chain-table-overlay"]', { hidden: true });
		assert.equal(await page.$eval('[data-testid="practice-props-chip"]', element => element.textContent), "1 node selected");
		await tabTo(back);
		await page.keyboard.press("Enter");
		await heading("What would you like to do?");
		await tabTo('[data-starting-mode="teach"]');
		await page.keyboard.press("Enter");
		await heading("New Learn session");
		assert.equal(await page.$('[data-testid="practice-props-chip"]'), null, "Learn hides remembered Practice picks");
		assert.equal(await page.$('[data-testid="practice-props-clear"]'), null);
		await tabTo(back);
		await page.keyboard.press("Enter");
		await heading("What would you like to do?");
		await tabTo('[data-starting-mode="practice"]');
		await page.keyboard.press("Enter");
		await heading("New Practice session");
		assert.equal(await page.$eval('[data-testid="practice-props-chip"]', element => element.textContent), "1 node selected", "Practice picks survive a Learn visit");
		await tabTo('[data-testid="practice-props-clear"]');
		await page.keyboard.press("Enter");
		assert.equal(await page.$eval('[data-testid="practice-props-chip"]', element => element.textContent), "Pick nodes");
		await tabTo('[data-testid="stats-model"]');
		await page.keyboard.press("Enter");
		await page.waitForSelector('[data-testid="model-menu"]');
		await page.keyboard.press("Escape");
		await tabTo('[data-testid="stats-thinking"]');
		const thinkingBefore = await page.$eval('[data-testid="stats-thinking"]', element => element.textContent);
		await page.keyboard.down("Shift"); await page.keyboard.press("Tab"); await page.keyboard.up("Shift");
		assert.ok(await focused('[data-testid="stats-thinking"]'), "Shift+Tab does not traverse backwards");
		await page.waitForFunction(before => document.querySelector('[data-testid="stats-thinking"]')?.textContent !== before, {}, thinkingBefore);
		await tabTo('[aria-label="Send"]');
		const before = creations;
		await page.keyboard.press("Space");
		await page.waitForSelector('[role="alert"]');
		await screenshot(`send-keyboard-${width}`);
		assert.equal(creations, before + 1, "Space activates Send once");
		assert.equal(await page.$eval('[role="textbox"]', element => element.textContent), "Keep this opening");
		await tabTo('[data-testid="attach-files"]');
		await page.keyboard.press("Enter");
		await page.waitForSelector('[role="menu"][aria-label="Attach files or a folder"]');
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("Enter");
		await page.waitForSelector('[role="textbox"] [role="img"][aria-label="/tmp/starting-flow-fixture/"]');
		await tabTo('[data-testid="dictation-toggle"]');
		await page.keyboard.press("Space");
		await page.waitForFunction(() => document.querySelector('[data-testid="dictation-toggle"]')?.textContent.includes("Deepgram key"));
		await chord("n");
		await heading("What would you like to do?");
		await tabTo('[data-starting-mode="teach"]');
		console.log(`PASS ${width}px: trusted Tab/Enter/Space choices, Back, picker arrows/selection, Clear, model/thinking, Send, attachments, dictation keyless path, New session; foreground isolation and draft retained`);
		needsSetup = true;
		await page.reload({ waitUntil: "networkidle2" });
		await page.keyboard.press("Tab"); await page.keyboard.press("Enter");
		await heading("New Learn session");
		await tabTo('[data-testid="setup-cta-keys"]');
		await page.keyboard.press("Space");
		await page.waitForSelector('[data-testid="setup-dialog"]');
		await screenshot(`setup-keyboard-${width}`);
		await page.keyboard.press("Tab");
		assert.ok(await page.evaluate(() => !!document.activeElement.closest('[data-testid="setup-dialog"]')), "setup owns focus; Tab cannot reach the background");
		await page.keyboard.press("Escape");
		await page.waitForSelector('[data-testid="setup-dialog"]', { hidden: true });
		console.log(`PASS ${width}px: setup is reachable with Tab/Space; dialog isolation and Escape preserved`);
		needsSetup = false;
		await page.goto(origin + "/knowledge", { waitUntil: "networkidle2" });
		await page.waitForSelector('[data-testid="knowledge-summary"]');
		await page.evaluate(() => document.fonts.ready);
		const geometry = await page.$eval('[data-testid="knowledge-summary"]', summary => {
			const bounds = summary.getBoundingClientRect();
			const pane = summary.closest("main").getBoundingClientRect();
			return { centerX: bounds.x + bounds.width / 2, centerY: bounds.y + bounds.height / 2, paneCenterX: pane.x + pane.width / 2, paneCenterY: pane.y + pane.height / 2, top: bounds.top, bottom: bounds.bottom, viewportHeight: innerHeight };
		});
		assert.ok(Math.abs(geometry.centerX - geometry.paneCenterX) <= 2, "Knowledge summary is horizontally centered in its pane");
		assert.ok(Math.abs(geometry.centerY - geometry.paneCenterY) <= 2, "Knowledge summary is vertically centered without obsolete composer clearance");
		assert.ok(geometry.top >= 0 && geometry.bottom <= geometry.viewportHeight, "Knowledge summary remains visible");
		await screenshot(`knowledge-geometry-${width}`);
		console.log(`PASS ${width}px: observable Knowledge geometry ${JSON.stringify(geometry)}`);
		await page.goto(origin + "/chat/new?mode=practice", { waitUntil: "networkidle2" });
		await heading("New Practice session");
		await tabTo(back); await page.keyboard.press("Space");
		await heading("What would you like to do?");
		await tabTo('[data-starting-mode="teach"]'); await page.keyboard.press("Enter");
		await heading("New Learn session");
		console.log(`PASS ${width}px: explicit Practice entry exposes keyboard Back and mode choice`);
	}
	assert.deepEqual(errors, [], "No browser errors");
} finally { await browser.close(); }
