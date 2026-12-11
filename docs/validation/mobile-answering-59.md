# #59 — Built-in Learn floating answer card

## Ownership and scope

- Ticket: <https://github.com/biehlio/learnharness/issues/59>, parent #55. Live bodies/comments and native blockers read before implementation; no blockers; assigned `@me`.
- Branch: `pi-subagents/implement-59-223ecef-9966-s0-t0`.
- Worktree: `/Users/mattbiehl/Documents/Mappings/learnharness-worktrees/worktrees/mobile-answering-integration/pi-worktree-223eceff-2c7b-4e1a-8c6f-b9c6dbd2463e-s0-0`.
- Clean starting HEAD exactly matched integration: `762a7e69c12899074dd237476e8d76c600bfb0eb`; no alignment/reset needed.
- Mechanical plan approved by supervisor before production edits. Existing QuestionDock/DockOverlay and submission contracts only. Plugin/Practice integration, reload/navigation recovery, and session controls remain #60/#61/#62; integrated release validation remains #63.

## Prototype primary source

Preserved local branch `prototype/mobile-answer-card`, full capture `e6f8b823253b336db9203e5a7c8a96d3f158178c`, parent `3b269cc6e6a59b0efdd6539f87fe2426d078081e`. All six prototype files plus original audit/design documents remain there. No push or launcher run. Reference and verdict recorded on [#59](https://github.com/biehlio/learnharness/issues/59#issuecomment-7604588728): adopt the combined 72px grip/lesson-scroll direction from #55, not throwaway implementation code. Production had no experimental wiring to remove.

## Acceptance coverage

- Browser phone boundary remains `<768px`, excluding Electron. Desktop/Electron controls unchanged in browser and focused regressions.
- Built-in graded, preference, and text inputs keep the existing mounted form, capture/preparation and confidence footer. Question and answer thinking now share the floating card rather than splitting question content into the transcript portal. Reading thinking remains a separate channel.
- Predictions open immediately; checks retain explicit reveal. A browser regression caught and fixed reserve-growth immediately hiding a revealed check: only actual upward lesson movement triggers distance-based hiding, not reserve growth.
- Single-select carousel browsing does not select. Unknown is directly available outside it; Selected shows full chosen content. Preferences retain Other; multi-select retains checkboxes.
- Grip has no text, an accessible name and native keyboard activation. 71px drag stays open; 72px hides. Lesson distance 72px stays open; 73px hides. Internal question/thinking/edge scrolling does not hide.
- Hidden forms remain mounted but are hidden/inert and submission-ineligible; no minimized answer control remains. Leaving/returning to bottom restores last-browsed position, selection, thinking and confidence. The existing preparation callback also checks current active/visible scope after asynchronous work.
- Card is capped at 70dvh, with internally scrolling question/thinking and pinned footer. VisualViewport resize/scroll bounds it above available keyboard space. A simulated 400px VisualViewport check proves boundary response, not real IME behavior.

## Serial validation and red/green

`mobile-answering-59/red-green.txt` retains per-slice commands' output. Initial focused baseline: 34/34. Accepted REDs: unknown still in carousel; question portal splitting interaction; missing grip; missing bottom reopen; keyboard bounds below simulated viewport; revealed check disappearing after reserve growth. Each has corresponding GREEN. The initial cyclic-DOM assertion produced an unexplained test-file exit (not valid RED), then a scalar assertion produced concrete RED. One expanded-browser attempt used a wrong reading-thinking selector; its failure is explicitly retained as a harness error, followed by the real reveal failure and fix.

Commands (from worktree root):

```sh
NODE_ENV=test TSX_DISABLE_CACHE=1 node --import tsx --test --test-concurrency=1 tests/confidence-submit.test.tsx tests/pending-question-form.test.tsx tests/question-layout-dock.test.tsx tests/pending-authority.test.ts tests/plugin-submission-ordering.test.ts
# 51/51 pass
NODE_ENV=test TSX_DISABLE_CACHE=1 node --import tsx --test --test-concurrency=1 tests/plugin-submission-components.test.tsx tests/plugin-submission-contracts.test.ts
# 17/17 pass
NODE_ENV=test TSX_DISABLE_CACHE=1 node --import tsx --test --test-concurrency=1 tests/plugin-submission-frontend.test.ts
# 12/12 pass: finalization, stale targets, reservation/duplicate prevention, refusal, retry
CARD_EVIDENCE_DIR=/tmp/issue-59/browser-final node scripts/check-mobile-learn-card.mjs
# 13 browser scenarios, zero page errors
node node_modules/typescript/bin/tsc --project docs/validation/mobile-answering-59/tsconfig.json --pretty false
# exit 0, no diagnostics; focused import graph, not full-repo typecheck
node node_modules/eslint/bin/eslint.js components/chat.tsx components/question-dock.tsx components/question-choices.tsx tests/confidence-submit.test.tsx tests/fixtures/mobile-learn-card.tsx
# exit 0, no diagnostics, no cache
node --check scripts/check-mobile-learn-card.mjs
# exit 0
git diff --check
# implementer reported exit 0; independent merge review found committed log whitespace (see below)
```

Focused output: `mobile-answering-59/focused-tests.txt`. Browser assertions and external HTTP fixture are committed as `scripts/check-mobile-learn-card.mjs` and `tests/fixtures/mobile-learn-card.tsx`. Results: `mobile-answering-59/results.json`; screenshot: `long-390.png`; hidden accessibility snapshot: `hidden-accessibility-390.json`. Active diagnostics also ran through file-edit TypeScript probes, explicit focused tsc and changed-file ESLint; no empty diagnostic cache is claimed as evidence.

## Independent integration review

Fresh merge review verified exact integration parent `762a7e69c12899074dd237476e8d76c600bfb0eb`, a clean worker tree/index, intended production/test-only scope, and retained prototype ancestry without promoting its implementation. Inspected source, browser assertions/results, screenshot, accessibility evidence, and guard-test receipts. Independent focused rerun: 36/36 passed (`confidence-submit`, `pending-question-form`, `question-layout-dock`). Initial rerun failed before execution because worker dependencies were absent; after approved ignored symlink reuse against the verified matching lock/install, tests passed. This was setup failure, not a product regression.

Merge: `6e1a141dea5eb850ccf8c2b43344a81c5185344e` (no conflicts). Review found only log formatting errors: `red-green.txt` trailing whitespace and extra final blank line; normalized separately without changing substantive output. Original raw log retained at `/tmp/mobile-answering-orchestration/merge-59/red-green-original.txt`. Final base-to-tip whitespace check and post-merge test results are recorded in the authoritative `merge-59.md` orchestration receipt. No substantive blockers found for #59; #63 release limitations below still apply.

## Resource and evidence limits

Reused existing ignored node_modules symlink, read-only. Root/source lock bytes match SHA256 `5b7f55be86a8e5bd4624ed5180602863659497c273904b580441f2174bb9f973`; all 1,260 installed hidden-lock package entries match version/resolved/integrity/link metadata, no extras. No installs, dependency mutations, full suite/build, child agents, pushes, PRs, or issue closure.

Browser is a real Chrome fixture bundling this checkout's real DockOverlay, Conversation, QuestionDock, carousel, confidence and production CSS. External GET responses are isolated; mutation requests refused; submitted capture is collected at the existing preparation seam without a backend. No app server started or audit-server/data access; browser closes in `finally`. This is not full-app canonical transport proof. Canonical/finalization/refusal/duplicate guards are separately covered by focused existing seams.

Physical-device keyboard/IME, safe areas, screen-reader conformance, structured plugin/problem inputs, controls-sheet coordination and same-tab recovery require #63 and their owning tickets. Headless metrics, an Electron user agent, and synthetic VisualViewport events do not prove physical-device behavior or the Electron runtime. Reviewer gate remains required before merger acceptance.
