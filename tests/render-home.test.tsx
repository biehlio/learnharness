import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { it } from "node:test";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime.js";
import { parseHTML } from "linkedom";
import { StartingDraftProvider } from "../components/starting-draft.tsx";
import { Home } from "../components/home.tsx";
import { ServerEventsProvider } from "../components/server-events.tsx";
import { renderWithInteractionLayers } from "./interaction-layer-render.tsx";

it("home offers the approved choices without a selected mode or composer", () => {
	const router = { bfcacheId: "mode-labels", back() {}, forward() {}, refresh() {}, push() {}, replace() {}, async prefetch() {} };
	const html = renderWithInteractionLayers(
		<AppRouterContext.Provider value={router}><PathnameContext.Provider value="/">
			<ServerEventsProvider connect={() => ({ close() {}, onOpen() {}, onEvent() {} })}>
				<StartingDraftProvider><Home initialConfigured /></StartingDraftProvider>
			</ServerEventsProvider>
		</PathnameContext.Provider></AppRouterContext.Provider>,
	);
	const { document } = parseHTML(html);
	assert.equal(document.querySelector("h1")?.textContent, "What would you like to do?");
	const choices = [...document.querySelectorAll('[data-starting-mode]')];
	assert.deepEqual(choices.map(button => button.textContent), [
		"LearnBuild understanding of a topic.",
		"PracticeWork through problems using what you know.",
	]);
	assert.equal(document.querySelector('[role="textbox"], [data-testid="home-mode-switch"]'), null);
	assert.equal(document.querySelector('[aria-pressed="true"]'), null);
});
