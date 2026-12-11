# Mobile answering — final-review corrections

## Scope and ownership

- Corrects the Spec P1 (native Practice live→canonical draft loss/stale dictation owner) and Standards P2 (duplicated answer grip) from the separate final reviews. No new UX/API or release acceptance.
- Branch: `pi-subagents/closeout-fix-findings-a6373ed-f704-s0-t0`.
- Isolated worktree: `/Users/mattbiehl/Documents/Mappings/learnharness-worktrees/worktrees/mobile-answering-integration/pi-worktree-a6373ed7-f4f0-48ab-bde9-60d83a5a6982-s0-0`.
- Starting integration/base: `0ac02ed8cb3f90f6e1f6867f402632fd9dc350f9`. Original spec base remains `3b269cc6e6a59b0efdd6539f87fe2426d078081e`.
- Fresh read-only GitHub reads of #55 and #61, including the desktop→phone precedence clarification, matched the reviewed live bodies/comments. Read AGENTS, glossary/domain guidance, applicable architecture/keyboard/dialog/plugin contracts, dictation ADR, installed Next client-component guidance, and implementation/TDD/review skills. No nested agents, installs, server, issue changes, pushes, or PRs.

## Corrections

Native Practice now owns an in-memory session draft as soon as its clean streamed acknowledgment makes the problem editable. Canonical adoption preserves that work only for the matching tool, call ID, content index, and complete input; only the temporary live message ID may change. Earlier append-only reads cannot erase still-unadopted work. Storage remains canonical-only; changed/refused/resolved/replacement input cannot inherit the old draft. Dictation writes through the current draft ref, including after a recovered owner replaces the initial owner.

QuestionDockForm renders the existing `MobileAnswerGrip`; its duplicate pointer state/markup is removed. The approved 72px threshold, cancellation, accessible name, and keyboard behavior are unchanged.

## Checked evidence

Raw logs and JSON are retained in `/tmp/mobile-answering-review-fixes`; selected receipts are committed in `mobile-answering-review-fixes/` alongside this report. The initial staged whitespace check found four whitespace-only assertion-output lines in two RED logs. Only trailing whitespace in those committed copies was stripped; raw originals remain untouched, with both hashes recorded in `whitespace-normalization.json`.

- RED: `session-red.txt` fails because an acknowledged live Practice problem has no draft. `dictation-red.txt` fails because appended dictation does not reach the new owner. `interim-adoption-red.txt` catches an earlier append-only record erasing live work during the fix. Each failure is retained, not represented as passing.
- GREEN: `focused-tests-final.txt`: **162 passed**, 18 suites, zero failures/cancellations/skips. Covers append/full canonical handover, canonical-only storage, changed input/content index, refusal, dismissal, replacement, current-edit precedence, current-owner dictation, and existing question/Practice guards.
- `handover-results.json`: focused real-Chrome streamed acknowledgment → typed edit → dictation → canonical adoption → dictation → same-tab reload; all work recovers without automatic submission.
- `recovery-results.json`: **25** affected browser scenario summaries, zero page errors. Existing Learn/native Practice/structured plugin same-tab recovery and guards plus the new live transition.
- `learn-results.json`: **13** affected Learn card browser summaries, zero page errors, including 71px/72px touch behavior, keyboard hiding, narrow layouts, desktop/Electron user-agent fixtures, and retained work.
- Focused TypeScript and changed TS/TSX ESLint: exit 0, empty diagnostic logs. Both changed browser scripts pass `node --check`.
- Root diagnostics: **FAILED**, 179 diagnostics, zero changed-file diagnostics. `diagnostic-comparison.json` compares with the committed integration-base #63 receipt: 179 prior/current, zero added/removed using file/code/message with whitespace-only message normalization and source offsets omitted. No passing root typecheck claimed; no baseline rerun.

### Failed browser run and concrete harness repair

`browser-learn.txt` retains a **30-second timeout failure** at the 72px drag assertion, with no completed scenarios (`learn-timeout-results.json`). Extracting the grip moved its class tokens to `mobile-session.tsx`, which this fixture's explicit Tailwind source list omitted. The failed generated CSS lacked `.touch-none`; the recovery fixture already included it. Adding that existing source file to the Learn harness restores `touch-action: none`. The corrected generated CSS contains the rule and the bounded rerun passes all 13 summaries. No production threshold adjustment or timeout-as-success interpretation.

## Serial commands

```sh
# Initial RED and focused GREEN used --test-name-pattern on the named files.
NODE_ENV=test TSX_DISABLE_CACHE=1 node --import tsx --test --test-concurrency=1 \
  tests/session-core.test.ts tests/plugin-problem-components.test.tsx \
  tests/render-practice-surface.test.tsx tests/pending-question-form.test.tsx \
  tests/question-layout-dock.test.tsx
node node_modules/typescript/bin/tsc --noEmit -p docs/validation/mobile-answering-61/tsconfig.json
node node_modules/eslint/bin/eslint.js components/practice-dock.tsx components/question-dock.tsx \
  components/session-core.ts tests/fixtures/mobile-practice-plugin-card.tsx \
  tests/plugin-problem-components.test.tsx tests/session-core.test.ts
DRAFT_HANDOVER_ONLY=1 DRAFT_EVIDENCE_DIR=/tmp/mobile-answering-review-fixes/browser-handover node scripts/check-mobile-draft-recovery.mjs
DRAFT_EVIDENCE_DIR=/tmp/mobile-answering-review-fixes/browser-recovery node scripts/check-mobile-draft-recovery.mjs
# Failed before correcting the fixture's CSS source list:
CARD_EVIDENCE_DIR=/tmp/mobile-answering-review-fixes/browser-learn node scripts/check-mobile-learn-card.mjs
# Corrected harness, separate retained output:
CARD_EVIDENCE_DIR=/tmp/mobile-answering-review-fixes/browser-learn-corrected node scripts/check-mobile-learn-card.mjs
node /tmp/mobile-answering-review-fixes/check-diagnostics.cjs current # exit 1: 179 baseline-equivalent diagnostics
node --check scripts/check-mobile-draft-recovery.mjs
node --check scripts/check-mobile-learn-card.mjs
git diff --check
```

The focused tests/TypeScript/ESLint were rerun after adding canonical-invalidation guard cases and final readability cleanup. Browser reruns had concrete reasons: the new transition, affected recovery/gesture regressions, and the diagnosed fixture CSS omission. All heavyweight commands were serial, with one owned browser at a time, each closed in `finally`. Compatible ignored dependency reuse was checked against source lock bytes and all 1,260 installed metadata entries; shared dependencies were not changed.

## Remaining gates

Independent fresh merger acceptance remains the correction gate. Final Standards and Spec axes remain separate. Physical-phone keyboard/IME, structured inputs, pinned controls, safe areas/orientation and real gesture acceptance remain unperformed. Browser fixture transport and same-tab storage are not full-app plugin HTTP persistence, physical-device, accessibility-conformance, or native Electron runtime proof. #55/#63 stay open. Prior workflow timeouts remain failures. No full suite/build/model audit was rerun. Exact final commit/range hygiene and unchanged original-source/index checks are in the external correction receipt.
