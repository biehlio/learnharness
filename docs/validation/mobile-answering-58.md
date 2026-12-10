# #58 — Explicit independent mobile confidence

## Scope and provenance

- Ticket: https://github.com/biehlio/learnharness/issues/58; parent #55. Live bodies/state/comments checked before editing: both open, no comments; native blocker response `[]`. Claimed with `gh issue edit 58 --repo biehlio/learnharness --add-assignee @me`. No issue closure/push/PR.
- Branch: `pi-subagents/implement-58-4d8be6b-71fd-s0-t0`.
- Worktree: `/Users/mattbiehl/Documents/Mappings/learnharness-worktrees/worktrees/mobile-answering-integration/pi-worktree-4d8be6be-81be-4dcc-993c-758bb9196dee-s0-0`.
- Clean starting HEAD equaled integration tip `ebb0bbbb4d1704812b119682b2cfc7a5424b9e69`; no alignment/discard needed. Integration tip still equals that base at final merge check.
- Prototype primary source preserved separately at `prototype/mobile-answer-card`, capture `e6f8b823253b336db9203e5a7c8a96d3f158178c`. Read its captured answer-card note with `git show`; no prototype code promoted or launcher run.
- Read AGENTS, GLOSSARY, applicable dictation ADR, TDD skill plus tests/mocking references, installed Next `use-client` guide, global shadcn/accessibility skills, and existing Button source. No new component/dependency installation or registry update. Supervisor approved mechanical plan and existing question/submission/browser seams.
- Existing ignored node_modules link reused read-only: root lock byte-equal to source and all installed version/resolved/integrity/link metadata matched lock. No install, rebuild, shared dependency mutation, learner data, secrets, or audit-server access.

## Delivered behavior

1. Existing `<768px`, non-Electron boundary unchanged. Mobile quiz/probe footer now has a current-confidence button beside the normal form Submit. Submit no longer opens confidence first. Other question/problem/plugin types receive no new confidence.
2. Existing default 50%, stops `0/30/50/70/90/100`, canonical capture, guarded preparation, dictation finalization, and desktop/Electron stepper/submission remain. Unknown disables confidence, displays the existing unavailable dash, and grading drops confidence.
3. Trigger opens the existing curved portaled popup independently, even before answer selection. Changes apply immediately; pointer release and unmodified Enter close without submitting or a Done step. Enter/release restore trigger focus. Escape/outside dismissal, edit-close/value retention, compaction/preparing guards, and failed-draft restoration remain covered.
4. Production diff is limited to `components/confidence-submit.tsx` and `components/question-dock.tsx`. No new public seam, floating-card dependency, alternate submission engine, plugin API, draft authority, or desktop redesign. #59 can use the existing footer; full host/card coordination stays in #63.

## TDD receipts

Merger hygiene note: the committed receipt copy has trailing whitespace normalized; original bytes remain available in commit `8019341a57877bb2117e811b158c2bd57b49a28a` and `/tmp/mobile-answering-merge-58/red-green-original.txt` (SHA-256 `fa5cf6ef6f545788ef997f1719510af0e9f9a1ef7f2fbc1698e10f230a1a1c12`). Test outcomes are unchanged. The implementer's clean-working-tree `git diff --check` did not validate committed evidence; merger range-check found and corrected ten whitespace-only lines.

Durable assertion/output receipts: [red-green.txt](mobile-answering-58/red-green.txt). Commands used `NODE_ENV=test TSX_DISABLE_CACHE=1 node --import tsx --test --test-concurrency=1`, with `--test-name-pattern` for each new slice.

| Slice | RED before implementation | GREEN |
|---|---|---|
| Visible default + direct Submit | Missing trigger: `undefined !== '50%'` | 1/1 |
| Independent opening + keyboard finish | Enter left popup open: `true !== false` | 1/1 |
| Tap/drag finish | Both releases left popup open: `true !== false` | 16/16 including retained tests |
| Adjustment before selection | Confidence trigger disabled: `true !== false` | 17/17 |
| Final reset/recovery/unknown regressions | Existing behavior retained, no new production change | 18/18 |

Pinned baseline: 14/14 passed. A preliminary slice-2 RED process exited with only `test failed`; it is **not** counted as assertion-level RED. Supervisor approved replacing unexpected DOM-node equality with Boolean absence assertions to avoid unbounded LinkeDOM inspection. The next run produced the explicit assertion-level failure above.

Final serial validation:

```sh
NODE_ENV=test TSX_DISABLE_CACHE=1 node --import tsx --test --test-concurrency=1 tests/confidence-submit.test.tsx
# 18 passed, 0 failed
NODE_ENV=test TSX_DISABLE_CACHE=1 node --import tsx --test --test-concurrency=1 tests/plugin-submission-frontend.test.ts
# 12 passed: reservation before dictation finalization, duplicate prevention, refusal/recovery
NODE_ENV=test TSX_DISABLE_CACHE=1 node --import tsx --test --test-concurrency=1 tests/question-layout-dock.test.tsx
# 12 passed
NODE_ENV=test TSX_DISABLE_CACHE=1 node --import tsx --test --test-concurrency=1 tests/pending-question-form.test.tsx
# 4 passed: canonical question remount/preservation
node node_modules/eslint/bin/eslint.js components/confidence-submit.tsx components/question-dock.tsx tests/confidence-submit.test.tsx
# exit 0, no cache/fixes
node node_modules/typescript/bin/tsc -p /tmp/mobile-answering-58/tsconfig.json
# exit 0; focused confidence test and its real imported graph
git diff --check
# exit 0
```

Focused tsconfig extends this worktree's tsconfig, sets `incremental:false`, points `typeRoots` to this worktree's node_modules/@types, includes the absolute `tests/confidence-submit.test.tsx`, and clears exclude. Raw logs are under `/tmp/mobile-answering-58/` (`focused-confidence`, `guard-regression`, `layout-regression`, `pending-regression`, `eslint`, `typecheck-focused`).

Active edit diagnostics emitted `JavaScript/TypeScript clean` for changed production/test files; this is not inferred from an empty cache. JSON/evidence script diagnostics were clean. PNG has no analyzer and was inspected visually.

### Broad typecheck limitation and pinned-baseline proof

`npm run typecheck` **failed**, with 179 diagnostics under unprepared plugin projects (missing `learnharness-plugin-api`/CodeMirror and consequent type errors). No diagnostics named the changed production/test files. No plugin setup/install was attempted.

A TypeScript compiler-host baseline overlay substituted the three changed TS/TSX files with exact `git show ebb0bbbb:<path>` bytes without modifying the checkout or dependencies. Full diagnostic bodies, including continuation lines, were byte-identical to current. See [comparison](mobile-answering-58/typecheck-comparison.json) and [reproduction script](mobile-answering-58/typecheck-baseline.cjs). Raw current/baseline logs: `/tmp/mobile-answering-58/typecheck.log` and `typecheck-baseline.log`. Their full-file SHA256s differ because the npm log has a script heading: respectively `781affd7a00f5434b4b33d89a2cb46f75f86a579d5fba4d0fde97ea1016d80ed` and `7fb64cfc3ad894ece6a745b9a67c6471ed03450ed6602b5fc12bb0c5fe121e2c`.

The first comparison incorrectly filtered continuation lines only on one side; inspection isolated that comparison-script error. Full-body comparison established identity, and the preserved script now compares full diagnostic bodies. This is not a passing broad typecheck. Independent reviewer should verify the baseline claim.

## Browser evidence

Supervisor-approved **component-browser** harness mounts the real QuestionDock, InteractionLayersProvider and production globals/utilities. Fixture input and submitted receipts are local; no model/backend/session data. It runs through `file://`, starts **no server**, and always closes its one owned Chrome instance. The source audit server was untouched.

Reproduce from this worktree root using the installed compatible dependencies and local Google Chrome:

```sh
mkdir -p /tmp/mobile-answering-58
node docs/validation/mobile-answering-58/build-browser.cjs
node docs/validation/mobile-answering-58/browser-check.cjs
```

[Results](mobile-answering-58/browser-results.json), [390×844 screenshot](mobile-answering-58/confidence-390.png), [accessibility tree](mobile-answering-58/accessibility-tree.json). Twelve checks passed, zero page errors:

- 390×844 visible 50% and one explicit Submit with no adjustment.
- Native Enter on confidence trigger; slider receives focus; arrow applies 70%; Enter closes, restores focus, does not submit.
- Escape/outside-touch close and preserve confidence; touch tap and CDP touch drag apply live and release closes without submitting.
- New mounted question resets to 50%; unknown disables control and omits submitted confidence (unknown chosen through DOM in this fixture, not a touch-navigation claim).
- Live width-only transition to 1024 preserves navigation time origin, desktop controls and one-step submission; fresh desktop 1024 also passes.
- 320/767 popup fit/no horizontal overflow; 768 desktop boundary; 390 Electron user-agent exclusion and one-step submission.

Harness build details/limits: installed esbuild, installed Tailwind 4.3.3 compiler resolved via @tailwindcss/postcss, production globals CSS and candidates from relevant component sources. `NODE_ENV=production`, remaining `process.env={}` are deterministic compile-time substitutes for Next's bundler environment; no real environment is serialized. Only unused `node:crypto` is external/side-effect-free for tree-shaking; the emitted bundle has **no** retained `node:crypto` reference. No coverage shim or production import change.

Setup failures and approved corrections are checkpointed in `/tmp/mobile-answering-58/`: package-root exports resolution (`browser-build.log`), unused barrel import (`browser-build-resolved.log`), missing UTF-8 metadata (`browser-diagnose.json`, screenshot), missing Next build constants (`browser-check-utf8.log`), and accidental Puppeteer emulation-mode reload (`browser-check-env.log`). Corrected harness uses explicit UTF-8, deterministic constants, and width-only live resize; successful output is `browser-results.json`. None is counted as feature RED or successful browser evidence.

## Remaining review/release boundaries

Independent reviewer gate required. #58 is delivered independently of the future card. #63 must confirm the full app's floating-card/footer interaction, real guarded submission/dictation, and representative built-in/plugin/problem flows. This fixture is not full-app equivalence, actual Electron runtime proof, screen-reader/WCAG conformance, or physical-phone keyboard/IME/safe-area proof. The physical-device release gate remains explicit in #63. No full test suite/build was run; tests/typechecks/browser work ran serially, no child agents, watchers, task-owned servers or browsers remain.
