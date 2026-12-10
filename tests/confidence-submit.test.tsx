import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { test } from "node:test";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { confidenceCurveIndex, confidenceCurvePoint, confidencePopupPlacement } from "../components/confidence-submit.tsx";
import { QuestionDock, type QuestionDockProps } from "../components/question-dock.tsx";
import { InteractionLayersProvider } from "../components/interaction-layers.tsx";
import { CONFIDENCE_STOPS, type QuestionAnswerData } from "../src/core/question-core.ts";
import type { BuiltinSubmissionCapture } from "../components/plugin-submission-adapters.ts";

const { window, document } = parseHTML("<html><body></body></html>");
let phone = true;
let electron = false;
Object.assign(globalThis, {
	window, document, HTMLElement: window.HTMLElement, Element: window.Element, Node: window.Node,
	IS_REACT_ACT_ENVIRONMENT: true,
	requestAnimationFrame: (callback: () => void) => setTimeout(callback, 0),
	cancelAnimationFrame: (id: number) => clearTimeout(id),
});
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { get userAgent() { return electron ? "Electron" : "Mobile"; } } });
const computedStyle = (element: Element) => ({ getPropertyValue: () => "0", direction: "ltr", visibility: (element as HTMLElement).style.visibility || "visible", display: "block" });
const observer = class { observe() {} unobserve() {} disconnect() {} };
Object.assign(globalThis, { getComputedStyle: computedStyle, ResizeObserver: observer, IntersectionObserver: observer, MutationObserver: window.MutationObserver });
Object.assign(window, { getComputedStyle: computedStyle, ResizeObserver: observer, IntersectionObserver: observer,
	requestAnimationFrame: (callback: () => void) => setTimeout(callback, 0), cancelAnimationFrame: (id: number) => clearTimeout(id),
	innerWidth: 390, innerHeight: 844, matchMedia: (query: string) => ({
	matches: query.includes("width") && phone, addEventListener() {}, removeEventListener() {},
}) });
Object.defineProperty(window.Element.prototype, "getBoundingClientRect", { configurable: true, value() {
	return { left: 326, right: 370, top: 300, bottom: 344, width: 44, height: 44 };
} });
// linkedom does not implement SVG focus; real focus and hit-testing are browser checks.
Object.defineProperty(window.Element.prototype, "focus", { configurable: true, value() {} });

const input = {
	question: "Predict the result", type: "predict", options: [{ label: "Yes", value: "yes" }, { label: "No", value: "no" }],
	correctAnswer: "yes", explanation: "Yes is correct.",
};
async function mount(overrides: Partial<QuestionDockProps> = {}) {
	const host = document.createElement("div"); document.body.append(host);
	const root = createRoot(host);
	const answers: QuestionAnswerData[] = [];
	let props = overrides;
	const render = () => act(async () => root.render(<InteractionLayersProvider>
		<QuestionDock toolName="quiz" toolCallId="confidence-q1" input={input} expanded onExpand={() => {}}
			onSubmit={answer => answers.push(answer)} dictationClaim={false} {...props} />
	</InteractionLayersProvider>));
	await render();
	return { host, answers,
		async update(overrides: Partial<QuestionDockProps>) { props = { ...props, ...overrides }; await render(); },
		async choose(index = 0) { await act(async () => host.querySelectorAll<HTMLButtonElement>('[role="radio"]')[index]!.click()); },
		async submit() { await act(async () => { host.querySelector("form")!.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); }); },
		async cleanup() { await act(async () => root.unmount()); host.remove(); },
	};
}
function popup() { return document.querySelector<HTMLElement>('[data-testid="confidence-popup"]'); }
async function key(target: Element, key: string) {
	await act(async () => target.dispatchEvent(Object.assign(new window.Event("keydown", { bubbles: true, cancelable: true }), { key })));
}

test("quarter-circle geometry maps every confidence stop and clamps beyond both ends", () => {
	const start = confidenceCurvePoint(0);
	assert.ok(Math.abs(start.x - 28) < 0.001 && Math.abs(start.y - 104) < 0.001);
	const end = confidenceCurvePoint(100);
	assert.ok(Math.abs(end.x - 112) < 0.001 && Math.abs(end.y - 20) < 0.001);
	for (const [index, value] of CONFIDENCE_STOPS.entries()) {
		const { x, y } = confidenceCurvePoint(value);
		assert.equal(confidenceCurveIndex(x, y), index);
	}
	assert.equal(confidenceCurveIndex(28, 150), 0);
	assert.equal(confidenceCurveIndex(130, 20), 5);
});

test("popup placement keeps its button aligned and stays within a phone viewport", () => {
	const button = { left: 326, top: 300, width: 44, height: 44 };
	const placement = confidencePopupPlacement(button, { left: 0, top: 0, width: 390, height: 844 });
	assert.equal(placement.left + placement.buttonLeft, button.left);
	assert.equal(placement.top + placement.buttonTop, button.top);
	assert.equal(placement.top + 12 + 104, button.top + 22);
	assert.ok(placement.left >= 8 && placement.left + 152 <= 382);
	const edge = confidencePopupPlacement({ ...button, left: 260, top: 2 }, { left: 0, top: 0, width: 320, height: 500 });
	assert.ok(edge.left >= 8 && edge.left + 152 <= 312 && edge.top >= 8);
});

test("mobile first Submit opens confidence, second sends the current value and reasoning", async () => {
	phone = true; electron = false;
	const fixture = await mount();
	try {
		assert.equal(fixture.host.querySelector('[aria-label="Increase confidence"]'), null);
		await fixture.choose();
		const editor = fixture.host.querySelector<HTMLElement>('[data-testid="thinking-field"] [data-file-path-input]')!;
		await act(async () => { editor.textContent = "My prediction"; editor.dispatchEvent(new window.Event("input", { bubbles: true })); });
		await fixture.submit();
		assert.equal(fixture.answers.length, 0);
		assert.ok(popup());
		const slider = popup()!.querySelector('[role="slider"]')!;
		assert.equal(slider.getAttribute("aria-valuenow"), "50");
		await key(slider, "ArrowRight");
		assert.equal(slider.getAttribute("aria-valuenow"), "70");
		assert.equal(popup()!.querySelector('[data-testid="confidence-curve-track"]')!.getAttribute("stroke"), popup()!.querySelector('[data-testid="confidence-curve-thumb"]')!.getAttribute("fill"));
		await act(async () => popup()!.querySelector<HTMLButtonElement>('[aria-label="Submit answer"]')!.click());
		assert.equal(fixture.answers.length, 1);
		assert.equal(fixture.answers[0]!.confidence, 70);
		assert.equal(fixture.answers[0]!.thinking, "My prediction");
	} finally { await fixture.cleanup(); }
});

test("filled curved backing clips paint and pointer hits to the same padded outline", async () => {
	const fixture = await mount();
	try {
		await fixture.choose(); await fixture.submit();
		const panel = popup()!;
		const surface = panel.querySelector<HTMLElement>('[data-testid="confidence-popup-surface"]')!;
		const outline = surface.querySelector('svg[aria-hidden="true"] path')!.getAttribute("d");
		assert.ok(panel.classList.contains("pointer-events-none"), "the rectangular positioning wrapper must not block invisible corners");
		assert.ok(surface.classList.contains("pointer-events-auto"));
		assert.equal(surface.style.clipPath, `path("${outline}")`, "visible fill and its hit area share the curved outline");
		assert.match(outline!, /A 106 106/, "the background follows the slider with padding beyond the thumb");
		assert.ok(panel.querySelector("button")!.classList.contains("pointer-events-auto"), "Submit remains clickable in front");
	} finally { await fixture.cleanup(); }
});

test("mobile Enter opens confidence and Enter in the popup submits without arrow-key double handling", async () => {
	phone = true;
	const fixture = await mount();
	try {
		await fixture.choose();
		await key(document.body, "Enter");
		assert.ok(popup()); assert.equal(fixture.answers.length, 0);
		const slider = popup()!.querySelector('[role="slider"]')!;
		await key(slider, "ArrowUp");
		assert.equal(slider.getAttribute("aria-valuenow"), "70");
		await key(slider, "Enter");
		assert.equal(fixture.answers.length, 1);
		assert.equal(fixture.answers[0]!.confidence, 70);
	} finally { await fixture.cleanup(); }
});

test("Escape and outside pointer close the popup but preserve confidence", async () => {
	const fixture = await mount();
	try {
		await fixture.choose(); await fixture.submit();
		await key(popup()!.querySelector('[role="slider"]')!, "End");
		await key(popup()!.querySelector('[role="slider"]')!, "Escape");
		assert.equal(popup(), null);
		await fixture.submit();
		assert.equal(popup()!.querySelector('[role="slider"]')!.getAttribute("aria-valuenow"), "100");
		await act(async () => document.body.dispatchEvent(new window.Event("pointerdown", { bubbles: true })));
		assert.equal(popup(), null); assert.equal(fixture.answers.length, 0);
	} finally { await fixture.cleanup(); }
});

test("answer changes close confidence and require a fresh confirmation", async () => {
	const fixture = await mount();
	try {
		await fixture.choose(); await fixture.submit();
		await key(popup()!.querySelector('[role="slider"]')!, "End");
		await fixture.choose(1);
		assert.equal(popup(), null);
		await fixture.submit();
		assert.equal(fixture.answers.length, 0);
		assert.equal(popup()!.querySelector('[role="slider"]')!.getAttribute("aria-valuenow"), "100");
	} finally { await fixture.cleanup(); }
});

test("I don't know bypasses confidence and omits it from the answer", async () => {
	const fixture = await mount();
	try {
		const unknown = [...fixture.host.querySelectorAll("button")].find(button => button.textContent?.includes("I don't know"))!;
		await act(async () => unknown.click()); await fixture.submit();
		assert.equal(popup(), null); assert.equal(fixture.answers.length, 1);
		assert.equal(fixture.answers[0]!.dontKnow, true);
		assert.equal(fixture.answers[0]!.confidence, undefined);
	} finally { await fixture.cleanup(); }
});

test("mobile confirmation preserves prepare-submission eligibility and blocks while preparing", async () => {
	let captured: BuiltinSubmissionCapture | undefined;
	const fixture = await mount({ onPrepareSubmission: capture => { captured = capture; } });
	try {
		await fixture.choose(); await fixture.submit();
		assert.equal(Boolean(captured), false);
		await act(async () => popup()!.querySelector<HTMLButtonElement>("button")!.click());
		assert.ok(captured);
		assert.equal(captured.isCurrent(), true, "the portaled popup is the active submission scope");
		assert.equal(captured.capture().confidence, 50);
		await fixture.update({ preparing: true });
		assert.equal(popup()!.querySelector<HTMLButtonElement>("button")!.disabled, true);
		captured = undefined;
		await fixture.submit();
		assert.equal(captured, undefined);
	} finally { await fixture.cleanup(); }
});

test("empty answers and compaction cannot open or submit mobile confidence", async () => {
	const fixture = await mount();
	try {
		await fixture.submit();
		assert.equal(popup(), null);
		await fixture.choose(); await fixture.update({ compactionRunning: true });
		await fixture.submit();
		assert.equal(popup(), null); assert.equal(fixture.answers.length, 0);
		await fixture.update({ compactionRunning: false }); await fixture.submit();
		assert.ok(popup());
		await fixture.update({ compactionRunning: true });
		await key(popup()!.querySelector('[role="slider"]')!, "Enter");
		assert.equal(fixture.answers.length, 0);
	} finally { await fixture.cleanup(); }
});

test("mobile ask questions retain one-step submission without confidence", async () => {
	const fixture = await mount({ toolName: "ask_user_question", input: { question: "Which one?", options: [{ label: "Yes" }, { label: "No" }] } });
	try {
		await fixture.choose(); await fixture.submit();
		assert.equal(popup(), null); assert.equal(fixture.answers.length, 1);
		assert.equal(fixture.answers[0]!.confidence, undefined);
	} finally { await fixture.cleanup(); }
});

test("leaving the mobile viewport closes confidence and restores desktop controls", async () => {
	const fixture = await mount();
	try {
		await fixture.choose(); await fixture.submit();
		assert.ok(popup());
		phone = false;
		await fixture.update({});
		assert.equal(popup(), null);
		assert.ok(fixture.host.querySelector('[aria-label="Increase confidence"]'));
		phone = true; await fixture.update({});
		assert.equal(popup(), null, "returning to mobile must not reopen an old confirmation");
	} finally { await fixture.cleanup(); phone = true; }
});

for (const mode of ["desktop", "electron"] as const) {
	test(`${mode} retains confidence buttons and one-step submission`, async () => {
		phone = mode === "electron"; electron = mode === "electron";
		const fixture = await mount();
		try {
			assert.ok(fixture.host.querySelector('[aria-label="Increase confidence"]'));
			await fixture.choose(); await fixture.submit();
			assert.equal(popup(), null); assert.equal(fixture.answers.length, 1);
		} finally { await fixture.cleanup(); phone = true; electron = false; }
	});
}
