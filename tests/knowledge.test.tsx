import React from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { it } from "node:test";
import { Knowledge } from "../components/knowledge.tsx";
import { mountPluginChrome } from "./helpers/plugin-chrome.tsx";

for (const rendering of [false, true]) it(`${rendering ? "graph" : "minimal"} Knowledge browses chains without a session composer or session creation`, async () => {
	const requests: { url: string; method: string }[] = [];
	const f = await mountPluginChrome({ activate() {} }, <Knowledge rendering={rendering} />, {
		pathname: "/knowledge",
		fetch: async (url, options) => {
			requests.push({ url: String(url), method: options?.method ?? "GET" });
			if (url === "/api/graph") return Response.json({ nodes: [], edges: [], propositions: [], chains: [], sessions: {}, fileSources: {} });
			if (url === "/api/graph/costs") return Response.json({ runs: [] });
			if (url === "/api/graph/status") return Response.json({ runs: [] });
			if (url === "/api/graph/render-settings") return Response.json({});
			if (url === "/api/chats") return Response.json({ chats: [] });
			if (url === "/api/graph/sources") return Response.json({ sources: [], organization: { version: 1, folders: [], placements: {} } });
			throw new Error(`Unexpected request: ${url}`);
		},
	});
	try {
		assert.equal(!!f.document.querySelector('[data-testid="knowledge-summary"]'), !rendering);
		assert.ok(f.document.querySelector('[data-testid="import-notes"]'), "retains notes extraction/import tools");
		assert.equal(f.document.querySelector('[data-attachment-composer], [data-testid="home-mode-switch"], [contenteditable]'), null);
		assert.doesNotMatch(f.document.body.textContent!, /paperclip/);
		const summary = f.document.querySelector('[data-testid="knowledge-summary"]');
		if (summary) assert.ok(!summary.parentElement!.classList.contains("pb-40"), "summary needs no composer clearance");
		await f.click(f.document.querySelector<HTMLElement>('[data-testid="open-chain-table"]')!);
		assert.ok(f.document.querySelector('[data-testid="chain-table-overlay"]'));
		await f.click(f.document.querySelector<HTMLElement>('[data-testid="chain-table-close"]')!);
		assert.equal(f.document.querySelector('[data-testid="chain-table-overlay"]'), null);
		assert.ok(requests.length > 0);
		assert.ok(requests.every(request => request.method === "GET"), "browsing never writes or creates a session");
	} finally { await f.close(); }
});
