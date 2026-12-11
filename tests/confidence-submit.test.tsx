import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import assert from "node:assert/strict";
import { test } from "node:test";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { confidenceCurveIndex, confidenceCurvePoint, confidencePopupPlacement } from "../components/confidence-submit.tsx";
import { QuestionDock, type QuestionDockProps } from "../components/question-dock.tsx";
import { MobileSessionContext } from "../components/mobile-session.tsx";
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
async function mount(overrides: Partial<QuestionDockProps> = {}, questionHost: HTMLElement | null = null) {
	const host = document.createElement("div"); document.body.append(host);
	const root = createRoot(host);
	const answers: QuestionAnswerData[] = [];
	let props = overrides;
	const render = () => act(async () => root.render(<InteractionLayersProvider>
		<MobileSessionContext.Provider value={questionHost ? { questionHost } : null}><QuestionDock key={props.toolCallId ?? "confidence-q1"} toolName="quiz" toolCallId="confidence-q1" input={input} expanded onExpand={() => {}}
			onSubmit={answer => answers.push(answer)} dictationClaim={false} {...props} /></MobileSessionContext.Provider>
	</InteractionLayersProvider>));
	await render();
	return { host, answers,
		async update(overrides: Partial<QuestionDockProps>) { props = { ...props, ...overrides }; await render(); },
		async choose(index = 0) { await act(async () => host.querySelectorAll<HTMLButtonElement>('[role="radio"]')[index]!.click()); },
		async openConfidence() { await act(async () => host.querySelector<HTMLButtonElement>('[data-confidence-trigger]')!.click()); },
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

test("mobile shows default confidence before selection and Submit sends without adjustment", async () => {
	phone = true; electron = false;
	const fixture = await mount();
	try {
		assert.equal(fixture.host.querySelector('[aria-label="Increase confidence"]'), null);
		assert.equal(fixture.host.querySelector('[data-confidence-trigger]')?.textContent, "50%");
		await fixture.choose();
		const editor = fixture.host.querySelector<HTMLElement>('[data-testid="thinking-field"] [data-file-path-input]')!;
		await act(async () => { editor.textContent = "My prediction"; editor.dispatchEvent(new window.Event("input", { bubbles: true })); });
		await fixture.submit();
		assert.equal(Boolean(popup()), false);
		assert.equal(fixture.answers.length, 1);
		assert.equal(fixture.answers[0]!.confidence, 50);
		assert.equal(fixture.answers[0]!.thinking, "My prediction");
	} finally { await fixture.cleanup(); }
});

test("filled curved backing clips paint and pointer hits to the same padded outline", async () => {
	const fixture = await mount();
	try {
		await fixture.choose(); await fixture.openConfidence();
		const panel = popup()!;
		const surface = panel.querySelector<HTMLElement>('[data-testid="confidence-popup-surface"]')!;
		const outline = surface.querySelector('svg[aria-hidden="true"] path')!.getAttribute("d");
		assert.ok(panel.classList.contains("pointer-events-none"), "the rectangular positioning wrapper must not block invisible corners");
		assert.ok(surface.classList.contains("pointer-events-auto"));
		assert.equal(surface.style.clipPath, `path("${outline}")`, "visible fill and its hit area share the curved outline");
		assert.match(outline!, /A 106 106/, "the background follows the slider with padding beyond the thumb");
		assert.equal(panel.querySelector("button"), null, "adjustment has no Submit or Done step");
	} finally { await fixture.cleanup(); }
});

test("mobile confidence opens independently and Enter closes adjustment without submitting", async () => {
	phone = true;
	const fixture = await mount();
	try {
		await fixture.choose();
		await fixture.openConfidence();
		assert.ok(popup()); assert.equal(fixture.answers.length, 0);
		const slider = popup()!.querySelector('[role="slider"]')!;
		await key(slider, "ArrowUp");
		assert.equal(slider.getAttribute("aria-valuenow"), "70");
		assert.equal(popup()!.querySelector('[data-testid="confidence-curve-track"]')!.getAttribute("stroke"), popup()!.querySelector('[data-testid="confidence-curve-thumb"]')!.getAttribute("fill"));
		assert.equal(fixture.host.querySelector('[data-confidence-trigger]')?.textContent, "70%");
		await key(slider, "Enter");
		assert.equal(Boolean(popup()), false);
		assert.equal(fixture.answers.length, 0);
		await fixture.submit();
		assert.equal(fixture.answers.length, 1);
		assert.equal(fixture.answers[0]!.confidence, 70);
	} finally { await fixture.cleanup(); }
});

test("Escape and outside pointer close the popup but preserve confidence", async () => {
	const fixture = await mount();
	try {
		await fixture.choose(); await fixture.openConfidence();
		await key(popup()!.querySelector('[role="slider"]')!, "End");
		await key(popup()!.querySelector('[role="slider"]')!, "Escape");
		assert.equal(Boolean(popup()), false);
		await fixture.openConfidence();
		assert.equal(popup()!.querySelector('[role="slider"]')!.getAttribute("aria-valuenow"), "100");
		await act(async () => document.body.dispatchEvent(new window.Event("pointerdown", { bubbles: true })));
		assert.equal(Boolean(popup()), false); assert.equal(fixture.answers.length, 0);
	} finally { await fixture.cleanup(); }
});

test("answer changes close adjustment while retaining confidence", async () => {
	const fixture = await mount();
	try {
		await fixture.choose(); await fixture.openConfidence();
		await key(popup()!.querySelector('[role="slider"]')!, "End");
		await fixture.choose(1);
		assert.equal(Boolean(popup()), false);
		await fixture.submit();
		assert.equal(fixture.answers.length, 1);
		assert.equal(fixture.answers[0]!.confidence, 100);
	} finally { await fixture.cleanup(); }
});

test("I don't know bypasses confidence and omits it from the answer", async () => {
	const fixture = await mount();
	try {
		const unknown = [...fixture.host.querySelectorAll("button")].find(button => button.textContent?.includes("I don't know"))!;
		await act(async () => unknown.click());
		const confidence = fixture.host.querySelector<HTMLButtonElement>('[data-confidence-trigger]')!;
		assert.equal(confidence.disabled, true);
		assert.equal(confidence.textContent, "—");
		await fixture.submit();
		assert.equal(Boolean(popup()), false); assert.equal(fixture.answers.length, 1);
		assert.equal(fixture.answers[0]!.dontKnow, true);
		assert.equal(fixture.answers[0]!.confidence, undefined);
	} finally { await fixture.cleanup(); }
});

test("mobile Submit preserves prepare-submission eligibility and blocks while preparing", async () => {
	const captures: BuiltinSubmissionCapture[] = [];
	const fixture = await mount({ onPrepareSubmission: capture => { captures.push(capture); } });
	try {
		await fixture.choose(); await fixture.openConfidence();
		await key(popup()!.querySelector('[role="slider"]')!, "Enter");
		assert.equal(captures.length, 0);
		await fixture.submit();
		assert.equal(captures.length, 1);
		assert.equal(captures[0]!.isCurrent(), true);
		assert.equal(captures[0]!.capture().confidence, 50);
		await fixture.update({ preparing: true });
		assert.equal(fixture.host.querySelector<HTMLButtonElement>('[aria-label="Submit answer"]')!.disabled, true);
		await fixture.submit();
		assert.equal(captures.length, 1);
		await fixture.update({ preparing: false });
		await fixture.openConfidence();
		assert.equal(popup()!.querySelector('[role="slider"]')!.getAttribute("aria-valuenow"), "50");
	} finally { await fixture.cleanup(); }
});

test("empty answers and compaction cannot submit mobile answers", async () => {
	const fixture = await mount();
	try {
		await fixture.submit();
		assert.equal(Boolean(popup()), false);
		await fixture.choose(); await fixture.update({ compactionRunning: true });
		await fixture.submit();
		assert.equal(Boolean(popup()), false); assert.equal(fixture.answers.length, 0);
		await fixture.update({ compactionRunning: false }); await fixture.openConfidence();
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
		assert.equal(Boolean(popup()), false); assert.equal(fixture.answers.length, 1);
		assert.equal(fixture.answers[0]!.confidence, undefined);
	} finally { await fixture.cleanup(); }
});

test("leaving the mobile viewport closes confidence and restores desktop controls", async () => {
	const fixture = await mount();
	try {
		await fixture.choose(); await fixture.openConfidence();
		assert.ok(popup());
		phone = false;
		await fixture.update({});
		assert.equal(Boolean(popup()), false);
		assert.ok(fixture.host.querySelector('[aria-label="Increase confidence"]'));
		phone = true; await fixture.update({});
		assert.equal(Boolean(popup()), false, "returning to mobile must not reopen an old confirmation");
	} finally { await fixture.cleanup(); phone = true; }
});

for (const mode of ["desktop", "electron"] as const) {
	test(`${mode} retains confidence buttons and one-step submission`, async () => {
		phone = mode === "electron"; electron = mode === "electron";
		const fixture = await mount();
		try {
			assert.ok(fixture.host.querySelector('[aria-label="Increase confidence"]'));
			await fixture.choose(); await fixture.submit();
			assert.equal(Boolean(popup()), false); assert.equal(fixture.answers.length, 1);
		} finally { await fixture.cleanup(); phone = true; electron = false; }
	});
}

for (const gesture of ["tap", "drag"] as const) {
	test(`mobile confidence ${gesture} applies immediately and release closes without submission`, async () => {
		const fixture = await mount();
		try {
			await fixture.choose(); await fixture.openConfidence();
			const slider = popup()!.querySelector<SVGSVGElement>('[role="slider"]')!;
			let captured = false;
			Object.assign(slider, { setPointerCapture() { captured = true; }, hasPointerCapture() { return captured; }, releasePointerCapture() { captured = false; } });
			const pointer = async (type: string, target: Element, x: number, y: number) => act(async () => {
				target.dispatchEvent(Object.assign(new window.Event(type, { bubbles: true, cancelable: true }), { pointerId: 1, clientX: x, clientY: y }));
			});
			const thumb = slider.querySelector('[data-confidence-hit]')!;
			// The fixture's SVG rect is 44px; the curve endpoints map to these screen coordinates.
			await pointer("pointerdown", thumb, gesture === "tap" ? 364.5 : 335.625, gesture === "tap" ? 306.875 : 335.75);
			if (gesture === "drag") await pointer("pointermove", slider, 364.5, 306.875);
			assert.equal(fixture.host.querySelector('[data-confidence-trigger]')?.textContent, "100%");
			assert.equal(fixture.answers.length, 0);
			await pointer("pointerup", slider, 364.5, 306.875);
			assert.equal(Boolean(popup()), false);
			assert.equal(fixture.answers.length, 0);
			await fixture.submit();
			assert.equal(fixture.answers[0]!.confidence, 100);
		} finally { await fixture.cleanup(); }
	});
}

test("mobile confidence can be adjusted before selecting an answer", async () => {
	const fixture = await mount();
	try {
		assert.equal(fixture.host.querySelector<HTMLButtonElement>('[data-confidence-trigger]')!.disabled, false);
		await fixture.openConfidence();
		await key(popup()!.querySelector('[role="slider"]')!, "Home");
		await key(popup()!.querySelector('[role="slider"]')!, "Enter");
		assert.equal(fixture.answers.length, 0);
		await fixture.choose(); await fixture.submit();
		assert.equal(fixture.answers[0]!.confidence, 0);
	} finally { await fixture.cleanup(); }
});

test("a new graded question resets confidence to 50 while a recovered failed draft keeps its value", async () => {
	const fixture = await mount();
	try {
		await fixture.choose(); await fixture.openConfidence();
		await key(popup()!.querySelector('[role="slider"]')!, "End");
		await key(popup()!.querySelector('[role="slider"]')!, "Enter");
		await fixture.update({ toolCallId: "confidence-q2" });
		assert.equal(fixture.host.querySelector('[data-confidence-trigger]')?.textContent, "50%");
		assert.equal(Boolean(popup()), false);
		await fixture.update({ toolCallId: "confidence-q3", initialDraft: {
			selection: { selected: new Set([0]), otherSelected: false, dontKnow: false }, thinking: "kept reasoning", text: "", other: "", confidenceIndex: 4,
		} });
		assert.equal(fixture.host.querySelector('[data-confidence-trigger]')?.textContent, "90%");
		await fixture.submit();
		assert.equal(fixture.answers[0]!.confidence, 90);
		assert.equal(fixture.answers[0]!.thinking, "kept reasoning");
	} finally { await fixture.cleanup(); }
});

test("mobile keeps unknown directly available and a full Selected summary separate from browsing", async () => {
	phone = true; electron = false;
	const fixture = await mount();
	try {
		const unknown = [...fixture.host.querySelectorAll('button')].find(button => button.textContent === "I don't know")!;
		assert.ok(unknown);
		assert.equal(Boolean(unknown.closest('[aria-label="Answer choices"]')), false, "unknown is not a carousel slide");
		await fixture.choose();
		const chosen = fixture.host.querySelector('[role="radio"][aria-checked="true"]')!;
		assert.equal(fixture.host.querySelector('[aria-label="Selected answer"]')?.textContent, `Selected: ${chosen.textContent!.replace(/^[A-Z]/, '')}`);
		await act(async () => fixture.host.querySelector<HTMLButtonElement>('[aria-label="Next answer"]')!.click());
		assert.equal(chosen.getAttribute('aria-checked'), 'true');
		await act(async () => unknown.click());
		assert.equal(fixture.host.querySelector('[aria-label="Selected answer"]')?.textContent, "Selected: I don't know");
		await fixture.submit();
		assert.equal(fixture.answers[0]?.dontKnow, true);
		assert.equal(fixture.answers[0]?.confidence, undefined);
	} finally { await fixture.cleanup(); }
});

test("mobile full question stays together and hidden work is retained but cannot submit", async () => {
	phone = true; electron = false;
	const transcriptHost = document.createElement('div'); document.body.append(transcriptHost);
	const fixture = await mount({}, transcriptHost);
	try {
		assert.equal(Boolean(fixture.host.querySelector('[data-question-part]')), true, 'question belongs with its thinking and submit, not in the transcript');
		assert.equal(transcriptHost.textContent, '');
		await fixture.choose();
		const chosenText = fixture.host.querySelector('[aria-label="Selected answer"]')!.textContent;
		const editor = fixture.host.querySelector<HTMLElement>('[data-testid="thinking-field"] [data-file-path-input]')!;
		await act(async () => { editor.textContent = 'Keep my thinking'; editor.dispatchEvent(new window.Event('input', { bubbles: true })); });
		await fixture.openConfidence();
		await key(popup()!.querySelector('[role="slider"]')!, 'End');
		await key(popup()!.querySelector('[role="slider"]')!, 'Enter');
		await fixture.update({ expanded: false });
		assert.equal(Boolean(fixture.host.querySelector('[data-testid="question-dock-bar"]')), false, 'no minimized mobile answer control');
		assert.equal(Boolean(editor.closest('[hidden][inert]')), true, 'hidden draft is not focusable');
		await fixture.submit();
		assert.equal(fixture.answers.length, 0, 'hidden answer cannot submit');
		await fixture.update({ expanded: true });
		assert.equal(fixture.host.querySelector('[aria-label="Selected answer"]')!.textContent, chosenText);
		assert.equal(editor.textContent, 'Keep my thinking');
		assert.equal(fixture.host.querySelector('[data-confidence-trigger]')?.textContent, '100%');
		await fixture.submit();
		assert.equal(fixture.answers[0]?.thinking, 'Keep my thinking');
	} finally { await fixture.cleanup(); transcriptHost.remove(); }
});
