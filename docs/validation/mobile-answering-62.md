# #62 — Mobile session-controls sheet

## Ownership and recovery

Ticket <https://github.com/biehlio/learnharness/issues/62>, parent #55. Live spec, ticket/comments, assignee and native blocker read: already assigned to biehlio; #59 closed. No duplicate claim, issue closure, push, or PR.

Branch `pi-subagents/finish-implement-62-4522e7f-c946-s0-t0`, worktree `/Users/mattbiehl/Documents/Mappings/learnharness-worktrees/worktrees/mobile-answering-integration/pi-worktree-4522e7f7-0c3f-40b7-826f-547ec36a002e-s0-0`. Clean starting HEAD and integration tip: `485f5c8abc75d095c1a420d68f02f07538ed7b64`.

Recovered the stopped worker's complete tracked/new-file patch rather than reimplementing it. Original artifact: `/var/folders/7g/zxgzrjpn70j3_lw4jz1t9mhc0000gn/T/pi-subagents-uid-501/async-subagent-runs/364c2aed-e39b-47a2-984a-25712d6538b0/worktree-diffs/step-0/task-0-worker.patch`. Preserved copy/hash: `/tmp/issue-62/recovery/preserved-worker.patch`, `patch.sha256`. SHA256 `babc2a7df0c90297e06d944741b11dab2c2f1c285f82472c7e0f98317a7d6d70`; `git apply --check` passed before applying only here. Production content matches that patch except for the approved keyboard-completion fix below. Recovery tightened the retained browser resize check (constant emulation flags, zero main-frame navigations), removed temporary geometry output, and added diagnostics/evidence. Human approval of HostDialog reuse and exact subtitle “Your place in the lesson” was retained, not reopened.

Read AGENTS, GLOSSARY, relevant dictation ADR, dialog-overlay contract, TDD/tests/mocking, shadcn/accessibility/frontend guidance, retained dialog/sheet docs and installed Next `use-client.md`. Supervisor approved reusing CommunityPluginBrowser's established dialog-local focus-cycle pattern to complete existing keyboard acceptance; global policy and unrelated dialogs remain untouched. No new design/scope/API decision.

## Acceptance mapping

| #62 acceptance | Implementation and observable evidence |
| --- | --- |
| Phone browser <768, excluding Electron; desktop unchanged | Existing viewport hook gates the single named **Session controls** overflow. Browser checks: 320/390/767px; unchanged header/standalone Plan at 768/1024 and 390px Electron UA. |
| Visible labels and existing applicability | Plan presence, graph-enabled/readable coverage, Practice exclusion and teaching-only plugin placement checked; disabled and unplaced plugin actions remain unavailable. Phase value is included in the accessibility tree. |
| Same-sheet Plan/coverage details and Back; plugin contracts | One HostDialog owns list/detail pages. Embedded Plan has no competing popup/layer; coverage uses existing reads/detail rendering. Enter activates Back. Plugin action captures the actual pending answer, thinking and 70% confidence with original top-bar/session/teaching context. |
| Restore visible/hidden answer and draft | Answer host remains mounted but hidden/inert; portaled confidence closes without changing confidence. Lesson-scroll notifications are ignored during suspension. Both visible and hidden starting states restore, including selected answer, thinking, 70% confidence and last-browsed position 2/3; later lesson leave/return still reopens. |
| Correct subtitle, no mastery/extraction changes | Exact approved wording asserted in Plan unit and browser tests. Existing derivation/extraction behavior and guarded submission engine are unchanged. |
| Accessible naming, keyboard/focus, detail/back, pending draft | Enter opens; actual Tab/Shift+Tab movement and both wrapping directions are asserted, skipping disabled/inert controls and hidden list controls on detail pages. Keyboard Back, Escape/close and opener return work. Named buttons, visible phase, accessibility snapshot and actual edited draft are retained. |
| Browser clipping/overflow and regressions | Sheet/Plan/coverage bounds and document horizontal overflow asserted at all three phone widths. Screenshots retained; inspected 320px list and 390px Plan. Responsive round-trip preserves draft without reloading or duplicating the form. |

## RED/GREEN and diagnostics

`mobile-answering-62/red-green.txt` retains original semantic REDs for subtitle, missing phone overflow, and inaccessible phase, followed by final browser GREEN. Original `red-plan.log` was a test-file timeout, not a semantic failure. Original `red-confidence-suspension.log` actually contains the same phase failure; it is **not** claimed as a separate confidence RED. Final browser assertions explicitly cover confidence-portal suspension. Raw original logs remain `/tmp/issue-62`; no filename alone was treated as proof.

Final review exposed a genuine gap: the original containment-only Tab assertions passed without moving focus because InteractionLayersProvider suppresses native Tab. `/tmp/issue-62/recovery/keyboard-red.log` proves the new semantic RED (heading retained focus instead of reaching Close). The approved local eligible-control cycle fixes this without changing global interaction policy. The first keyboard GREEN attempt completed 390px, then timed out opening controls at 320px: the harness raced confidence's existing requestAnimationFrame focus return. It now waits for the observable close/focus return, not an arbitrary delay. Raw timeout logs remain `keyboard-green.log`; final `keyboard-final.log` passes all cases.

Prior worker's substantive 71-test/browser results were inspected before recovery. Current-worktree checks: **129 passed test executions** (77 focused/guard, 27 coverage, 25 HostDialog/interaction-layer/Plan; Plan intentionally rerun after the keyboard fix); `focused-tests.txt`. Browser: **9 scenario summaries, zero page errors**; `results.json`, accessibility snapshot, list/Plan images. Raw recovery logs/screenshots remain `/tmp/issue-62/recovery`.

Focused TypeScript graph and changed-source ESLint pass. Root `npm run typecheck` is not green: exactly **179 existing plugin dependency/type diagnostics**, matching prior #61 evidence by file/code/message with whitespace-only normalization; zero new/removed/changed-file diagnostics. `typecheck-comparison.json` records this. No repeated baseline or dependency installation was used to hide the failure.

## Exact serial commands

Run from the owned worktree root:

```sh
NODE_ENV=test TSX_DISABLE_CACHE=1 node --import tsx --test --test-concurrency=1 \
  tests/confidence-submit.test.tsx tests/plan-chip-toggle.test.tsx \
  tests/plugin-chrome.test.tsx tests/pending-question-form.test.tsx \
  tests/question-layout-dock.test.tsx tests/extraction-coverage.test.tsx \
  tests/pending-authority.test.ts tests/plugin-submission-components.test.tsx \
  tests/plugin-submission-contracts.test.ts tests/plugin-submission-ordering.test.ts
# 77 passed; focused-tests.log. Node ignored the absent extraction-coverage path;
# the correct coverage file was immediately run separately, below.
NODE_ENV=test TSX_DISABLE_CACHE=1 node --import tsx --test --test-concurrency=1 \
  tests/render-extraction-coverage.test.tsx
# 27 passed; coverage-tests.log
NODE_ENV=test TSX_DISABLE_CACHE=1 node --import tsx --test --test-concurrency=1 \
  tests/host-dialog.test.tsx tests/interaction-layers.test.ts tests/plan-chip-toggle.test.tsx
# 25 passed after keyboard fix; keyboard-regression-tests.log
npm run typecheck
# exit 2, 179 existing diagnostics; final-typecheck.log
python3 /tmp/issue-62/recovery/compare-diagnostics.py
# zero new/removed/changed-file diagnostics; final-diagnostics-comparison.log
node node_modules/typescript/bin/tsc --noEmit -p docs/validation/mobile-answering-62/tsconfig.json
# exit 0 after keyboard fix; keyboard-focused-typecheck.log
node node_modules/eslint/bin/eslint.js components/chat.tsx \
  components/confidence-submit.tsx components/extraction-coverage.tsx \
  components/mobile-session-controls.tsx components/mobile-session.tsx \
  components/phase-divider.tsx components/plan-block.tsx components/plugin-chrome.tsx \
  tests/plan-chip-toggle.test.tsx tests/fixtures/mobile-session-controls.tsx
# exit 0 after keyboard fix; keyboard-eslint.log
node --check scripts/check-mobile-session-controls.mjs
CONTROLS_EVIDENCE_DIR=/tmp/issue-62/recovery/keyboard-red node scripts/check-mobile-session-controls.mjs
# exit 1 before local focus-cycle fix; keyboard-red.log
CONTROLS_EVIDENCE_DIR=/tmp/issue-62/recovery/keyboard-final node scripts/check-mobile-session-controls.mjs
# exit 0; keyboard-final.log, keyboard-final/results.json
```

Root diagnostics comparison parses the raw tsc log against `/tmp/issue-61/current-diagnostics.json`; only message whitespace and source positions are normalized. Dependency lock bytes equal integration/source, and all 1,260 installed hidden-lock entries match version/resolved/integrity/link metadata (`/tmp/issue-62/recovery/dependencies.json`). Existing ignored dependency symlink was reused read-only; no shared-package mutation or install.

## Limits and cleanup

Real Chrome fixture renders production Chat, HostDialog, question controls and plugin registration/capture; only HTTP/events/plugin data are synthetic and mutations are refused. InteractionLayersProvider's real global native-Tab suppression is mounted; the full app shell/KeyboardShortcuts dispatcher is not. The fixture does **not** execute a live model, persist a saved learner record, or prove actual Electron runtime, screen-reader usability, physical keyboard/IME, safe areas or full accessibility conformance. Existing global keyboard policy is preserved, not redesigned. #63 still requires actual branch-correct integrated app/live 20-answer audit, saved-record verification and physical-device release validation.

No production route/debug/prototype fixture surface, core submission changes, full suite/build, server, nested agent, secrets or learner-data writes. One browser ran and closed in `finally`; no owned browser/server/watcher remains. Original lesson-audit files/index/branch and unrelated worktrees/processes were not changed. `git merge integrate/mobile-answering-ux` reported already up to date at the pinned base. Base-to-actual-tip whitespace/scope checks and an index with no staged files are required in the final receipt. Self-review found no blocker; independent reviewer gate remains required.
