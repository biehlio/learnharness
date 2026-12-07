import React from "react";
(globalThis as Record<string, unknown>).React = React;

import assert from "node:assert/strict";
import { it } from "node:test";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime.js";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime.js";
import { parseHTML } from "linkedom";
import { Home } from "../components/home.tsx";
import { ServerEventsProvider } from "../components/server-events.tsx";
import { renderWithInteractionLayers } from "./interaction-layer-render.tsx";

it("home offers Learn and Practice with either knowledge rendering setting", () => {
	const router = { bfcacheId: "mode-labels", back() {}, forward() {}, refresh() {}, push() {}, replace() {}, async prefetch() {} };
	for (const rendering of [true, false]) {
		const html = renderWithInteractionLayers(
			<AppRouterContext.Provider value={router}><PathnameContext.Provider value="/">
				<ServerEventsProvider connect={() => ({ close() {}, onOpen() {}, onEvent() {} })}>
					<Home initialConfigured rendering={rendering} />
				</ServerEventsProvider>
			</PathnameContext.Provider></AppRouterContext.Provider>,
		);
		const { document } = parseHTML(html);
		const modes = [...document.querySelectorAll('[data-testid="home-mode-switch"] button')];
		assert.deepEqual(modes.map(button => button.textContent), ["Learn", "Practice"]);
		assert.ok(document.querySelector('[aria-label="What do you want to learn?"]'));
	}
});
