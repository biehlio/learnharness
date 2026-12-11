# #61 — Canonical same-tab mobile draft recovery

## Ownership and recovery checkpoint

- Ticket <https://github.com/biehlio/learnharness/issues/61>, parent #55; live assignee/comments and native blocker checked (#59 closed). Already assigned to `@me`; no duplicate claim, issue closure, push, or PR.
- Branch `pi-subagents/implement-61-caca068-4c4b-s0-t0`; worktree `/Users/mattbiehl/Documents/Mappings/learnharness-worktrees/worktrees/mobile-answering-integration/pi-worktree-caca0682-bf6a-458e-9c50-b9a54070b9b6-s0-0`.
- Base/integration `b533068c9478c5b78eccbaedd3b6073f05dd7f8f`. This resumes the timed-out worker, not a fresh implementation. No live writer or task-owned browser/server remained at recovery. Before edits, its staged binary diff, source tar/hashes, status, and all `/tmp/issue-61` evidence were preserved under `/tmp/mobile-answering-orchestration/recovery-61-before`. No resets or worktree allocation.
- The human's desktop→phone precedence clarification was already recorded in [the issue comment](https://github.com/biehlio/learnharness/issues/61#issuecomment-7607978194): valid saved canonical work restores only when this mount has no learner edits; otherwise current work wins and persists. Renderer initialization/default publications are not learner edits.
- Read AGENTS, GLOSSARY, dictation ADR, applicable implementation/TDD/diagnosis/review skills, shadcn/accessibility guidance, and installed Next client-component guide. No new product/API decision or private production test hook.

## Implemented behavior

`SessionModel` retains only data for canonical pending input/occurrence, scoped by session in browser `sessionStorage`. It validates recovered built-in selection/confidence/browse fields and structured plugin state, preserving separate answer/reading thinking. Canonical resolution, dismissal, replacement, changed input, session, or occurrence removes eligibility and prunes saved work. Storage denial, corrupt data, and quota errors leave in-memory use intact.

The browser adapter connects after hydration only below 768 CSS px and outside Electron. Current learner edits beat older saved work on desktop→phone transitions. Built-in form changes, native Practice thinking, plugin host thinking, editor input/interaction publications, and answer dictation participate without changing plugin APIs. Mount/default ready or empty publications do not suppress valid recovery. Plugin draft replacement also retires its editor publication lease, preventing late old callbacks from owning a new canonical input.

Restoration never sends anything or restores availability/execution authority. Existing reconciliation, input availability, renderer validation, capture/preparation, dictation finalization, stale-target, uncertainty, failed-POST and duplicate-submit guards remain exercised. Desktop/Electron do not restore phone drafts or erase saved phone work merely by mounting.

## RED/GREEN and exact evidence

- `mobile-answering-61/red-green.txt`: original worker RED/GREEN (only trailing whitespace stripped in committed evidence; exact raw logs retained in `/tmp/issue-61`)  for built-in, structured question/problem, pre-Submit edits, native Practice, changed input, corrupt selection, and native draft-owner replacement; resumed editor-only transition RED and replacement-editor RED/GREEN; final browser GREEN.
- `/tmp/issue-61/editor-only-red.log`: current desktop structured code was overwritten by the saved code; fixed by host edit tracking. `/tmp/issue-61/replacement-editor-red.log`: both replacement canonical input tests sent zero inputs; fixed by binding editor lifetime/publications to the replacement draft. Final focused tests include these regressions.
- Earlier `/tmp/issue-61/browser-final.log` and `recovery-boundary-red.log` are retained, not presented as final product failures. The resumed harness initially changed Puppeteer's `isMobile` flag during resize, which can implicitly reload and discard current memory. The final harness keeps emulation flags constant and asserts no main-frame navigation on untouched/empty-publication resize. A temporary diagnostic probe was removed; raw `/tmp/issue-61/boundary-probe.log` remains.
- `mobile-answering-61/focused-tests.txt`: final 325/325 tests, 20 suites, serial. `results.json`: 24 browser scenario summaries, zero page errors. Four `*-recovered.png` images show recovered built-in/native/structured drafts.
- Existing Learn and Practice/plugin card browser regressions also pass: `learn-results.json` (13 summaries), `plugin-results.json` (34 summaries). Their raw logs/screenshots remain `/tmp/issue-61/recovery-acceptance-{learn,plugin}-regression` and matching `.log` files.

## Serial validation commands

Run from the owned worktree root. The focused command was:

```sh
NODE_ENV=test TSX_DISABLE_CACHE=1 node --import tsx --test --test-concurrency=1 \
  tests/confidence-submit.test.tsx tests/pending-authority.test.ts \
  tests/pending-question-form.test.tsx tests/plugin-problem-components.test.tsx \
  tests/plugin-problem-flow.test.ts tests/plugin-problem-frontend.test.ts \
  tests/plugin-question-canonical-order.test.ts tests/plugin-question-components.test.tsx \
  tests/plugin-question-confirmation.test.ts tests/plugin-question-frontend.test.ts \
  tests/plugin-question-lifecycle.test.tsx tests/plugin-question-presentation-recovery.test.tsx \
  tests/plugin-submission-components.test.tsx tests/plugin-submission-contracts.test.ts \
  tests/plugin-submission-frontend.test.ts tests/plugin-submission-ordering.test.ts \
  tests/practice-flow.test.ts tests/question-layout-dock.test.tsx tests/session-core.test.ts
# 325 passed; /tmp/issue-61/recovery-acceptance-tests.log
node node_modules/typescript/bin/tsc --noEmit -p docs/validation/mobile-answering-61/tsconfig.json
# exit 0; focused graph, not full-repo success
# Changed .ts/.tsx paths from git diff HEAD --name-only were passed to:
node node_modules/eslint/bin/eslint.js <changed-source-paths>
# exit 0, no diagnostics; recovery-acceptance-eslint.log
node --check scripts/check-mobile-draft-recovery.mjs
DRAFT_EVIDENCE_DIR=/tmp/issue-61/recovery-acceptance-browser node scripts/check-mobile-draft-recovery.mjs
CARD_EVIDENCE_DIR=/tmp/issue-61/recovery-acceptance-learn-regression node scripts/check-mobile-learn-card.mjs
PRACTICE_CARD_EVIDENCE_DIR=/tmp/issue-61/recovery-acceptance-plugin-regression node scripts/check-mobile-practice-plugin-card.mjs
# all passed; one browser at a time, closed in finally
node /tmp/issue-61/check-diagnostics.cjs current
# current: 179 diagnostics; changed-file diagnostics: 0
```

The original root diagnostic baseline was NOT passing (179 diagnostics). No baseline was rerun during recovery. Final root diagnostics still match all 179 existing file/code/message entries, normalizing only message whitespace and omitting shifted source offsets; zero new diagnostics. `typecheck-comparison.json` records this explicitly. Raw baseline/current JSON and checker remain `/tmp/issue-61`. Earlier lint including `.mjs` returned an ignored-file warning; final changed-source lint excludes ignored scripts and script syntax is checked explicitly.

## Limits and cleanup

Real Chrome `file://` fixtures run production components/session hook, actual tab storage, plugin host registration, and existing guarded capture/preparation. External canonical HTTP responses and unsuccessful POSTs are fixtures; this is not full-app saved-session, live model, physical device, real keyboard/IME, Electron runtime, or full accessibility-conformance evidence. Integrated live audit and physical keyboard/safe-area/gesture release checks remain explicit in #63; #62 owns controls-sheet UI. No prerequisites' regressions are deferred there.

Only focused tests/diagnostics/browser checks ran, serially; no full suite/build, nested agents, application server, saved learner-data mutation, or real secrets. The ignored read-only dependency symlink was recreated only after matching source lock bytes and all 1,260 installed hidden-lock metadata entries. No installs, dependency writes, source-checkout/index/branch edits, or unrelated process changes. No owned browser/server/watcher remains. Final integration merge and clean index/worktree verification are recorded in the worker receipt. Self-review found no remaining blocker; independent reviewer acceptance is still required.
