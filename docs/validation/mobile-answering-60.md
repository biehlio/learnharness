# #60 — Practice and plugin floating answer cards

## Ownership

- Ticket: <https://github.com/biehlio/learnharness/issues/60>; parent #55. Full cached spec/ticket and live bodies/comments/state read; native blocker #59 confirmed closed; claimed `@me`. No issue closure, PR, push, or integration-checkout edits.
- Branch: `pi-subagents/implement-60-b425dac-290e-s0-t0`.
- Worktree: `/Users/mattbiehl/Documents/Mappings/learnharness-worktrees/worktrees/mobile-answering-integration/pi-worktree-b425dace-93cd-4324-94c7-22d4da4ccb88-s0-0`.
- Clean starting HEAD exactly matched integration: `d215b1b42de81be74af7dc64e613ff07c782666b`. No reset/alignment necessary. Final `git merge refs/heads/integrate/mobile-answering-ux`: already up to date at the same SHA.
- Supervisor approved the mechanical implementation plan and isolated, serverless browser fixture. Read AGENTS, GLOSSARY, dictation ADR, TDD skill/references, installed Next client-component guides, and applicable frontend/shadcn/accessibility guidance. No new public test seam or plugin authoring API.
- Prototype primary source remains the separate local `prototype/mobile-answer-card` branch, capture `e6f8b823253b336db9203e5a7c8a96d3f158178c`. Read its captured audit and prototype verdict; no throwaway code promoted or launcher used.

## Acceptance coverage

1. `DockOverlay` now applies its existing phone-only floating-card ownership, keyboard bounds, reserve immunity, and dismissal/reopening machine to native Practice, plugin questions, and plugin problems. Practice occurrence changes participate in mobile arrival identity. Desktop/Electron boundary remains unchanged.
2. Practice statement/custom editor and plugin question presentation/editor scroll inside the card; existing thinking and Submit controls stay pinned. Structured editors are never portaled or remounted on hide, retaining their draft and internal scroll position. The obsolete statement portal helper is removed. No carousel/confidence is imposed on these inputs.
3. The grip has no visible text, retains accessible naming/native keyboard activation, and uses the approved 72px drag threshold. Lesson distance 72px stays open, 73px hides; internal/edge scrolling does not dismiss. Hidden host is absent/inert with no minimized control; leaving/returning to bottom reopens it. Plugin handles receive `active: false` while hidden; hidden editors cannot focus or submit.
4. Existing plugin registration/availability/readiness/occurrence ownership, capture, preparation, dictation finalization, reconciliation and stale-target guards are retained. Native Practice now also rejects deferred capture after its mobile form becomes hidden/covered. A draft remains input data, never execution authority. Existing refusal/cancel/retry/duplicate-submission coverage passes.
5. Real registered structured plugin editors run through the real docks and shared reservation/finalization/preparation runner in the browser fixture. Browser checks cover 390/320/767px, long content and thinking, pinned Submit, 70% cap, simulated keyboard bounds, retained code/thinking/scroll, reveal and separate reading/answer channels, stale/unavailable occurrences, refused/canceled/hidden preparation and explicit retry. Existing scripted-model Practice/plugin flow and canonical/session tests provide complementary transport/authority coverage.
6. Existing Learn browser checks also pass, including graded/preference inputs, unknown, confidence, reveal, and desktop/Electron-UA regressions.

## Red/green evidence

`mobile-answering-60/red-green.txt` retains the 71-test baseline and four RED/GREEN slices:

- Practice statement incorrectly lives in transcript portal; GREEN full statement plus mounted thinking retention.
- Plugin question lacks accessible grip; GREEN structured draft/editor/scroll retention and hidden command refusal.
- Real Practice host does not supply grip; GREEN production host wiring.
- Deferred Practice capture reads a hidden form; GREEN refuses capture and retains thinking for reopening/retry.

One intermediate DOM-harness run reported `0 !== 1` because linkedom's synthetic `.click()` has no native keyboard `detail: 0`. The fixture now supplies that event property explicitly. It was not accepted as a product RED. Initial fixture typing diagnostics (missing payload/nodeId and widened question type) were fixed before browser validation. All final changed-file diagnostics are clean; no empty diagnostic-cache claim.

## Serial commands/results

From this worktree root; `NODE_ENV=test TSX_DISABLE_CACHE=1 node --import tsx --test --test-concurrency=1` is abbreviated below as `TEST` only for readability:

```sh
TEST tests/plugin-problem-components.test.tsx tests/plugin-question-components.test.tsx tests/plugin-submission-components.test.tsx
# baseline: 71/71
TEST tests/plugin-problem-components.test.tsx
# Practice RED/GREEN and hidden-capture RED/GREEN; final 16/16
TEST tests/plugin-question-components.test.tsx
# plugin question RED/GREEN; final 53/53
TEST tests/plugin-problem-components.test.tsx tests/plugin-question-components.test.tsx tests/plugin-submission-components.test.tsx tests/plugin-submission-frontend.test.ts tests/plugin-submission-contracts.test.ts tests/plugin-submission-ordering.test.ts tests/render-practice-surface.test.tsx
# 115/115; focused-tests.txt
TEST tests/plugin-question-lifecycle.test.tsx tests/plugin-question-presentation-recovery.test.tsx tests/plugin-problem-flow.test.ts tests/plugin-problem-frontend.test.ts tests/plugin-question-frontend.test.ts tests/practice-flow.test.ts tests/pending-authority.test.ts tests/pending-question-form.test.tsx tests/confidence-submit.test.tsx
# 72/72; regression-tests.txt
TEST tests/plugin-problem-components.test.tsx tests/plugin-question-components.test.tsx
# final formatting cleanup: 69/69
PRACTICE_CARD_EVIDENCE_DIR=/tmp/issue-60/browser-final node scripts/check-mobile-practice-plugin-card.mjs
# 34 scenarios; zero page errors; results.json
CARD_EVIDENCE_DIR=/tmp/issue-60/learn-regression node scripts/check-mobile-learn-card.mjs
# 13 scenarios; zero page errors; learn-results.json
node node_modules/typescript/bin/tsc --project docs/validation/mobile-answering-60/tsconfig.json --pretty false
# exit 0; focused import graph, not a full-repo typecheck
node node_modules/eslint/bin/eslint.js components/chat.tsx components/mobile-session.tsx components/practice-dock.tsx components/plugin-question-dock.tsx components/plugin-problem-dock.tsx tests/plugin-question-components.test.tsx tests/plugin-problem-components.test.tsx tests/fixtures/mobile-practice-plugin-card.tsx
# exit 0; no diagnostics, no cache
node --check scripts/check-mobile-practice-plugin-card.mjs
# exit 0; repository ESLint ignores scripts, so syntax checked explicitly
# git diff --check: exit 0
```

Focused explicit tsc and ESLint also ran after the last production/test cleanup. Active edit diagnostics found no remaining TS errors; complexity notices concern existing large host components and do not replace the focused diagnostics. Screenshots `practice-390.png`, `question-390.png`, `problem-390.png` show the simulated 400px available viewport; all-width screenshots remain task-owned under `/tmp/issue-60/browser-final`. Browser scripts close Chrome in `finally`; no application server started, unrelated audit server used/stopped, or background watcher left behind.

## Resource and review limits

Reused the preexisting ignored dependency symlink read-only. Root/source lock bytes match; all 1,260 installed hidden-lock metadata entries match version/resolved/integrity/link. No installs, dependency writes, full suite/build, or subagents. Diagnostic/test/browser tasks ran serially.

The browser fixture substitutes external HTTP/module transport and collects prepared inputs without a canonical backend. Its real registration/DOM/capture/preparation evidence is not a live full-app saved-session demonstration. Existing canonical/session/scripted-model tests complement it; integrated full-app confirmation belongs to #63. Simulated VisualViewport and Electron user agent do not prove physical keyboard/IME, safe areas, screen-reader conformance, or Electron runtime. Physical-device release checks remain explicit in #63. Same-tab reload/navigation recovery is #61; controls-sheet integration is #62/#63. No scope workaround implemented for those tickets.

Self-review: no substantive blockers found against #60; independent reviewer gate remains required. No claim to close #60 or satisfy the #63 physical-device release gate.
