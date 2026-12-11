# #56 — Answer-order-independent explanations

## Provenance and approved scope

- Ticket: https://github.com/biehlio/learnharness/issues/56; parent #55. Live bodies/state/comments and native blockers checked before implementation: both open, no comments, no blockers. Claimed `@me`; not closed.
- Branch: `pi-subagents/implement-56-30a19f3-9635-s0-t0`.
- Worktree: `/Users/mattbiehl/Documents/Mappings/learnharness-worktrees/worktrees/mobile-answering-integration/pi-worktree-30a19f31-9fa3-49c0-bbe0-267855f7a6cc-s0-0`.
- Clean starting HEAD and integration base: `3b269cc6e6a59b0efdd6539f87fe2426d078081e`. Integration ancestry verified.
- Reference only: `prototype/mobile-answer-card` at `e6f8b823253b336db9203e5a7c8a96d3f158178c`, `UX-AUDIT-BASIC-STOICISM.md`, AI-03. Prototype remains separate; no prototype code promoted.
- Human clarification via supervisor: **guidance + narrow guard**. Reject explicit option-letter/position references through existing validation/repair. Do not blanket-reject ambiguous “the first question” or legitimate ordinal reasoning. Clarification recorded at https://github.com/biehlio/learnharness/issues/56#issuecomment-7603696328.
- Read AGENTS, GLOSSARY, applicable ADR, TDD skill and both references, and installed Next `use-client` guide. No production Next/React UI change.

## Changes and acceptance coverage

- Shared authoring guidance, both quiz/probe tool descriptions, and shared explanation schema metadata require answer content independent of shuffled positions. Guidance explicitly repairs the audit's ambiguous wording with a content-based example.
- `quizInputProblems` detects explicit `option A`, numbered options, and ordinal option references. Existing tool `invalidInputResult` returns repair instructions; the existing display parser rejects the same invalid input. No rewriting, new model pipeline, or new public seam.
- Tool regressions exercise both agents, accepted repair, ordinary ordinal reasoning, and intentionally accepted ambiguous audit prose.
- Offline question/session integration proves the rejected call returns an error to the existing model loop, then only the corrected replacement becomes pending.
- Deterministic fixture preserves audit quotes and reconstructed authored option order. It labels the question prefix and synthetic identifiers honestly rather than inventing the missing full tool call.
- Actual seeded display projection yields `{A:2,B:3,C:1}`, `{A:2,B:1,C:3}`, `{A:1,B:3,C:2}`. Correct identity is always `judgment`, grading remains correct/wrong as appropriate, and the visible check follows C/B/A. The audit's unknown-answer case opens Why and reads the full intended claim in every order. Input remains unchanged.
- No shuffling, grading, option-identity, submission-guard, desktop, or schema-shape redesign.

## Serial red → green evidence

All test invocations use `NODE_ENV=test TSX_DISABLE_CACHE=1 node --import tsx --test --test-concurrency=1` followed by the listed files. Raw task logs: `/tmp/mobile-answering-56/` (temporary); decisive receipts are preserved here.

| Stage | File(s) | Result |
|---|---|---|
| Pinned clean baseline | `tests/question-core.test.ts tests/question-tools.test.ts tests/answered-card-layout.test.tsx` | 100 passed, 0 failed |
| Guard RED, before validator edit | `tests/question-tools.test.ts` | 1 failed: `probe: Option A is correct.`; actual `true`, expected `false` |
| Guard GREEN | same | 29 passed, 0 failed |
| Guidance RED, before prompt/description edits | same | 1 failed: shared guidance did not match `/answer content/`; ordinal and guard cases passed |
| Guidance GREEN | same | 31 passed, 0 failed |
| Display RED, original audited explanation in fixture | `tests/answered-card-layout.test.tsx` | 1 failed, 3 passed: `Why names the intended claim, not its original array position`; actual `false`, expected `true` |
| Display GREEN, content-authored fixture | same | 4 passed, 0 failed |
| Recovery before adding regression | `tests/malformed-question-recovery.test.ts` | 18 passed, 0 failed |
| Final focused run | all four files above | **123 passed, 0 failed**, 4069.892875 ms |

Final exact test command:

```sh
NODE_ENV=test TSX_DISABLE_CACHE=1 node --import tsx --test --test-concurrency=1 tests/question-core.test.ts tests/question-tools.test.ts tests/answered-card-layout.test.tsx tests/malformed-question-recovery.test.ts
```

## Active diagnostics and resources

- `node node_modules/typescript/bin/tsc -p /tmp/mobile-answering-56/tsconfig.json`: exit 0, no diagnostics. Target config extends this worktree's tsconfig, disables incremental output, sets local `node_modules/@types` as typeRoots, and includes only the changed TS/TSX files (plus their imported graph): `src/core/question-core.ts`, `src/agent/tools.ts`, `tests/question-tools.test.ts`, `tests/answered-card-layout.test.tsx`, `tests/malformed-question-recovery.test.ts`, `tests/fixtures/question-explanation.ts`. Excludes node_modules and .next.
- `node node_modules/eslint/bin/eslint.js src/core/question-core.ts src/agent/tools.ts tests/question-tools.test.ts tests/answered-card-layout.test.tsx tests/malformed-question-recovery.test.ts tests/fixtures/question-explanation.ts`: exit 0, no diagnostics, no cache.
- Editing diagnostics actively checked each changed source/test, including fixing two test typing errors; final TS diagnostics clean. `git diff --check`: exit 0.
- Compatible dependencies reused read-only through ignored local symlink after byte-equal root locks and all 1,260 installed metadata entries matched version/resolved/integrity/link, with no extras. Lock SHA-256 `5b7f55be86a8e5bd4624ed5180602863659497c273904b580441f2174bb9f973`. No install or shared package mutation.
- One writer; tests/typecheck/lint serial. No server, browser, watcher, full suite, build, push, PR, integration-checkout edit, or issue closure.
- Recoverable editor precondition (source had been read with bash rather than the read tool) was checkpointed; supervisor approved prescribed read/retry. No alternate runtime/CLI used.

## Limits and handoff

The narrow lexical guard is **not** a semantic correctness guarantee. Ambiguous “the first question,” other phrasings, quoted/markup-separated letters, and translations can escape it. Content-based guidance and the audited display regression address the observed ambiguity without banning ordinary ordinal prose. Existing historical answer snapshots are not silently rewritten. The corrected fixture proves display behavior, not compliance of all future generations. Representative generated-question evaluation belongs to #57; integrated/browser confirmation belongs to #63. This DOM Why interaction is not physical-device, layout, keyboard/IME, or browser-release evidence. Independent reviewer gate remains required.
