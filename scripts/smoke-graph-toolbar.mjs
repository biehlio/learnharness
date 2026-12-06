/** Browser regression for the populated graph toolbar, against a running local app.
 * Run: node scripts/smoke-graph-toolbar.mjs [http://localhost:3000]
 * Uses synthetic graph data, blocks non-GET requests and external traffic, and
 * never starts a model turn. LH_TEST_CHROME overrides the installed Chrome path.
 */
import assert from "node:assert/strict";
import puppeteer from "puppeteer-core";

const origin = new URL(process.argv[2] || "http://localhost:3000").origin;
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname), "Use a local development server");
const node = {
	id: "n_toolbar_fixture", name: "Toolbar fixture", statement: "Synthetic toolbar regression data.",
	aliases: [], createdAt: "2026-01-01T00:00:00.000Z", provenance: [],
};
const graph = {
	nodes: [node], propositions: [node], edges: [], logicalEdges: [], impLinks: [], chains: [],
	sessions: {}, fileSources: {}, nodeSessions: {}, clusters: [], positions: { [node.id]: { x: 0, y: 0 } },
};
const browser = await puppeteer.launch({
	executablePath: process.env.LH_TEST_CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	headless: true,
});
try {
	const page = await browser.newPage();
	const errors = [];
	page.on("pageerror", error => errors.push(error.message));
	await page.setRequestInterception(true);
	page.on("request", async request => {
		try {
			const url = new URL(request.url());
			if (url.origin !== origin || request.method() !== "GET") return await request.abort();
			if (url.pathname === "/api/graph") return await request.respond({
				status: 200, contentType: "application/json", body: JSON.stringify(graph),
			});
			if (url.pathname === "/api/events") return await request.respond({ status: 204 });
			await request.continue();
		} catch (error) { errors.push(String(error)); }
	});
	for (const width of [320, 390, 402, 639, 640, 768, 1440]) {
		await page.setViewport({ width, height: 874, isMobile: width < 640, hasTouch: width < 640 });
		await page.goto(origin, { waitUntil: "domcontentloaded" });
		await page.waitForSelector('input[aria-label="Search nodes"]', { visible: true });
		await page.evaluate(() => document.fonts.ready);
		const layout = await page.evaluate(() => {
			const search = document.querySelector('input[aria-label="Search nodes"]');
			const row = search.closest(".graph-chrome-fade-in").parentElement;
			const rect = element => {
				const { x, y, right, bottom, width, height } = element.getBoundingClientRect();
				return { x, y, right, bottom, width, height };
			};
			const actions = [...row.querySelectorAll("button")].filter(button => button.getBoundingClientRect().width > 0);
			return {
				search: rect(search), actions: actions.map(rect),
				controls: [search, ...actions].map(element => {
					const bounds = rect(element);
					const hit = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
					return { ...bounds, hitTestable: hit === element || element.contains(hit) };
				}),
			};
		});
		for (const control of layout.controls) {
			assert.ok(control.x >= 0 && control.right <= width, `${width}px: control clipped: ${JSON.stringify(control)}`);
			assert.ok(control.hitTestable, `${width}px: control is obscured`);
		}
		assert.ok(layout.search.width >= 120, `${width}px: search must remain usable`);
		assert.ok(layout.actions.length >= 3, "Chains, extraction, and settings must render");
		if (width < 640) {
			assert.ok(layout.actions.every(action => action.y >= layout.search.bottom), `${width}px: actions belong below search`);
			assert.ok(layout.actions.every(action => Math.abs(action.y - layout.actions[0].y) < 8), `${width}px: actions share a second row: ${JSON.stringify(layout.actions)}`);
		} else {
			assert.ok(layout.actions.every(action => Math.abs(action.y - layout.search.y) < 8), `${width}px: desktop stays on one row`);
		}
		await page.type('input[aria-label="Search nodes"]', "no-match-fixture");
		await page.waitForFunction(() => document.body.textContent.includes("No matching nodes."));
		console.log(`PASS ${width}px: visible toolbar, working search, ${width < 640 ? "two rows" : "one row"}`);
	}
	assert.deepEqual(errors, [], "No browser errors");
} finally {
	await browser.close();
}
