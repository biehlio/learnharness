# Recovery command ledger

Recovery on 2026-12-11; cwd is the task worktree named in the adjacent report. All operations serial. This ledger distinguishes inspected inherited receipts from recovery execution.

## Inherited, not rerun

- Focused Node/tsx tests: original selected-file argv not present in retained output. `focused-tests.txt` records 511 pass / 0 fail / 0 cancelled / 0 skipped. No fabricated exact invocation.
- `scripts/check-mobile-learn-card.mjs`, `scripts/check-mobile-practice-plugin-card.mjs`, `scripts/check-mobile-draft-recovery.mjs`, `scripts/check-mobile-session-controls.mjs`: inspected completed outputs, respectively 13/34/24/9 scenario summaries. No new browser fixture run.
- `npm run typecheck`: failed with 179 diagnostics; inspected raw output and retained prior/current comparison, not rerun. Zero added/removed file/code/message entries under the stated normalization.
- `npm run plugins:build-core` and `npm run plugins:build-authoring`: inspected final passing receipts. Earlier failed setup attempts remain raw under `/tmp/mobile-answering-63`; see report. No build rerun.
- Actual Learn 20-answer/model audit and Practice submission: inspected raw action/canonical evidence. Not repeated. The old workflow timeout remains a failure regardless of individual completed receipts.

## Executed during recovery

| Command / operation | Result |
| --- | --- |
| `pwd; git status --short; git branch --show-current; git rev-parse HEAD` plus targeted process ownership inspection | Clean expected branch/base; no previous worker writer; owned orphan Next/Chrome identified |
| `git status --porcelain=v1 --untracked-files=all`, `git diff --binary`, `git diff --cached --binary`, `git ls-files --others --exclude-standard -z`; external `cp -R` of task evidence | Preserved before acting at `/tmp/mobile-answering-63-recovery-20261211-093015`; untracked list/diffs empty |
| `gh issue view N --json number,title,body,comments,state` for N=55 through 63, with `GH_REPO=biehlio/learnharness` | Read-only live authority: all bodies match previous captures; #55/#63 open |
| First `curl --fail --silent http://127.0.0.1:3010/api/chats/chat_mxj9dlyy_964317a0 -o /tmp/mobile-answering-63/practice-saved.json` | Failed while missing dependency teardown broke orphan server; follow-on read ENOENT. Not acceptance success |
| Root `cmp package-lock.json` to source lock; Node comparison of installed hidden-lock version/resolved/integrity/link fields | Match, 1,260 installed metadata entries, zero differences/extras |
| `cp -cR /Users/mattbiehl/Documents/Mappings/learnharness-worktrees/lesson-audit/node_modules node_modules` into absent destination | Task-private COW dependency restoration, no install/shared mutation |
| `curl --silent --show-error --max-time 40 -w '\nHTTP:%{http_code}\n' http://127.0.0.1:3010/api/chats/chat_mxj9dlyy_964317a0 -o /tmp/mobile-answering-63/practice-saved.json` | Existing server recovered; HTTP 200 |
| `node /tmp/mobile-answering-63/control.cjs snapshot` | Reattached existing owned browser; Practice already solved, no pending editor |
| `node /tmp/mobile-answering-63/control.cjs run /tmp/mobile-answering-63/finish-practice.js` | Passed canonical scalar + same-tab resolved reload, no mutation, controls and overflow assertions; `live/finish-practice.txt` |
| Puppeteer connect + `Browser.close`; `kill -TERM 27267`; PID/port check | Owned browser/server/children absent, no port-3010 listener; no duplicate browser/server launched |
| Targeted `git grep` of production prototype component/import/route activation identifiers; `git rev-parse`/`ls-tree` of retained prototype | No production activation found; complete prototype capture retained |
| Manifest SHA-256 check against each original raw source and normalized committed copy | All 30 selected evidence mappings match |
| `node --check` for each `docs/validation/mobile-answering-63/checks/*` | Passed |
| Selected-evidence token/private-key-pattern scan | No matches; auth/settings/browser profile and full session transport envelopes excluded from commit |

Final commit/merge hashes, base..tip whitespace hygiene, clean index and remaining gates are reported in the authoritative recovery output artifact, avoiding self-referential commit hashes here. No full-suite/build/typecheck rerun or new model turn was made.
