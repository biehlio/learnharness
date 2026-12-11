# #63 integrated validation — RELEASE_GATE

**Not complete. Keep #63 and #55 open.** Physical-phone keyboard/IME acceptance is unavailable. Fresh independent merger review is still required; the later completed-branch Standards and Spec reviews are separate gates. No issue bodies/statuses were modified during this recovery.

## Provenance and recovery

- Ticket: <https://github.com/biehlio/learnharness/issues/63>, parent #55. Live #55–#63 bodies/comments read again on 2026-12-11; bodies match the prior worker's captures. #56–#62 closed; #55/#63 open.
- Branch: `pi-subagents/finish-implement-63-234ad1a-0eab-s0-t0`.
- Cwd: `/Users/mattbiehl/Documents/Mappings/learnharness-worktrees/worktrees/mobile-answering-integration/pi-worktree-234ad1a3-be1e-4805-97f0-0c44097d70c9-s0-0`.
- Base/execution HEAD/integration tip: `2d8f91e6a4b5c75951317375aba9dd4b9da4ecf8`. Original approved full base: `3b269cc6e6a59b0efdd6539f87fe2426d078081e`.
- First recovery operation preserved clean status, tracked/index binary diffs, untracked list (empty), and all `/tmp/mobile-answering-63` evidence externally at `/tmp/mobile-answering-63-recovery-20261211-093015`. No reset, branch reallocation, nested worker, push or PR. No surviving prior worker/action driver was writing; the orphan owned server/browser were identified before interaction.
- The prior workflow **timed out and failed**. Its individual completed receipts remain evidence, not proof of successful workflow completion. Its last action, `action-1797010070488.result`, actually completed the Practice exercise before timeout. Recovery inspected both canonical disk and GET state first and did **not** type/submit the work again.
- Recovery metadata tools do not expose workflow-item timeout; intended top-level 5,400,000ms configuration could not be independently verified. No harness debugging was attempted.
- AGENTS, glossary, relevant dictation ADR, issue-tracker/domain instructions, implementation skill and installed Next CLI/Turbopack docs read. No design, production, plugin API, auth/account/model or threshold change was necessary.

## Evidence map

Selected secret-free receipts, scripts and screenshots are committed in [`mobile-answering-63/`](mobile-answering-63/). [`manifest.json`](mobile-answering-63/manifest.json) maps original raw SHA-256 to committed SHA-256; text receipts have only trailing-whitespace/final-newline normalization. Original raw files, full synthetic saved sessions, action results, fixture bundles, logs and profiles remain externally preserved, not bulk-committed. Auth/settings/private profiles and unrelated logs are excluded.

| Layer | Completed evidence | Important boundary |
| --- | --- | --- |
| Focused repository tests | `focused-tests.txt`: **511 pass, 0 fail/cancelled/skipped**, 61 suites; includes shuffled Why, authoring, confidence, submission guards, canonical/session drafts and controls | Completed before timeout, not rerun. Original selected-file command argv was not retained in the raw receipt; no guessed command is presented as execution evidence. |
| Learn component browser | `fixtures/learn.json`: 13 scenario summaries | Actual Chrome + production components; isolated transport, not live saved session |
| Practice/plugin component browser | `fixtures/practice-plugin.json`: 34 scenario summaries | Registered structured editors, real docks/preparation runner; isolated transport, not full-app plugin HTTP persistence |
| Same-tab component browser | `fixtures/recovery.json`: 24 summaries, zero page errors | Real sessionStorage/reload/away-back, canonical fixtures; covers reused occurrence, different session, resolved/stale input, failed POST, renderer defaults, availability and desktop→phone edit precedence |
| Controls component browser | `fixtures/controls.json`: 9 summaries | Named controls, actual Tab/Shift+Tab cycle, detail/Back/Escape, plugin action capture/availability, visible/hidden prior state, responsive boundary |
| Live Learn | `live/saved-verification.json`, `live/answers-ui.jsonl`, `live/initial-integrated.json`, screenshots | Actual app at branch-correct `127.0.0.1:3010`, existing normal ChatGPT connection, isolated `LH_DATA_DIR=/tmp/mobile-answering-63/data`; no fixture transport |
| Live Practice | `live/practice-original-result.json`, `live/practice-verification.json`, `live/finish-practice.txt`, screenshots | Actual app/model and canonical saved record. Recovery adds only resolved-state/reload checks, no extra model turn |

Fixtures exercise 390×844 plus 320/767 widths, 768/1024 wide and Electron **UA** boundaries. They cover exact 71/72px grip and 72/73px lesson-scroll boundaries, internal-scroll safety, no minimized bar, retained browse/selection/thinking/confidence/structured editor, 70% cap, pinned controls and simulated visualViewport resize. Simulated keyboard sizing is not physical IME evidence. Electron UA checks are not an Electron runtime launch. Four browser fixture runs and the 511 tests were not repeated during recovery.

## Live Learn audit: saved record, UX and content

Session `chat_mxj8qdzo_a3e793f9`, configured `chatgpt:gpt-6.2-astra`, medium thinking. Completed before timeout; **20 unique graded toolCallIds, 15 correct / 2 incorrect / 3 unknown, answer-thinking 20, reading-thinking 3**, confidence stops 30/50/70/90/100. Unknown records omit confidence in both canonical details and model-visible envelope. Verifier compares thinking, reading-thinking, confidence and option order across those representations. Two probes, seven predictions and eleven checks; 17/20 recorded option orders differ from authored order. No repeat of the 20 model answers.

Full-app checks retained in scripts/receipts:

- Default 50%, keyboard-adjusted 70%, selection distinct from browsing, same-tab reload restores answer-thinking/selection/confidence and last-browsed 2/3; controls temporarily replace the card, Escape/keyboard close restores it with no overflow.
- Explicit check reveal; separate reading-thinking and answer-thinking, 72px grip hide, leave/return reopening, navigation away/back recovery, complete disappearance. Plan/coverage details and Back stay in one modal; exact subtitle “Your place in the lesson”.
- Preference plan acceptance uses appropriate non-confidence input. Saved 20-answer uniqueness verifies no duplicated graded answers. Resolved Learn reload leaves pending draft storage empty and does not revive a card (`live/resolved-learn-reload.json`).
- Live width sweep at 320/390/767/768/1024 shows no overflow and expected mobile controls boundary. This sweep was **after resolution**, with no pending card; long pending-card width coverage is from the component fixtures, not that live sweep.

Qualitative evaluation of actual configured-app output (implementation-assistant judgment, not independent/blind or statistical evaluation):

| Actual item | Finding |
| --- | --- |
| Q1/Q3, hot face / lasting flush | Misconception “must calm down first” was graded incorrect. Prediction holds judgment/action open while varying only physical duration; content-based Why, not displayed letter/position. |
| Q6 unknown, sister's request | Feedback identifies the actual weighing gap, does not confirm an unselected answer, and teaches “what would actually go unmet” before a fresh shop-commitment check. More concrete than the captured audit's misleading agreement. |
| Q10 deliberate incorrect, 50% | Wrong claim that clinic refusal proves weak commitment receives targeted cancellation-minute comparison, distinguishing missed opportunities from unwanted outcomes. |
| Q14 correct, 30%, confused reasoning | Does not treat the correct pick as mastery: explicitly contrasts guilt with the grounds for apology; Q15 transfers to notification/outage and relief. |
| Q16 unknown | Acknowledges timing uncertainty; explains why warning before departure preserves the guest's choice without promising a usable route. |
| Q18–Q20 final transfer | Radio cause, election timing and conditional application authorization require using distinctions in new decisions, rather than repeating the immediately preceding sentence. |

Distractors generally represent identifiable wrong models (outcome guarantees, withdrawal of duty, emotion as verdict, invented causes, overriding another's decision); no “responsible for keeping the road open” distractor was observed in these samples. Strong socially desirable options and repeatedly favored authoring positions can still cue answers; a simulated learner is not a diagnostic study. No claim about all future output, causal improvement rate, full pedagogical validity or accessibility conformance. Prober feedback is not incorrectly judged by Teacher repair rules. #56 deterministic three-order learner-facing Why regression and legitimate ordinal-language checks are in the passing focused receipt; #57's captured negative controls/illustrative evaluations remain in its committed evidence, not relabeled as live results here.

## Live Practice completion without resubmission

Session `chat_mxj9dlyy_964317a0`: solve `3(x−2)=x+8`. Prior action receipt records editor reload recovery, no confidence, Practice-only controls, hide/leave-return/reopen retention, no overflow and explicit Submit thinking. Saved state shows exactly **one** `practice-thinking` entry tied to the problemCallId, **one** `conclude(outcome=solved)`, seven messages and `turnInFlight=false`. Correct steps and substitution yield x=7.

Recovery's `checks/finish-practice.js` reads canonical GET state, reloads the same tab, verifies no stale editor/card/Submit thinking, checks Practice controls/Escape/no coverage, and observes **zero API mutations** with unchanged message count. This missing resolved-state verification passed at 390×844. Screenshot inspected: solved result/model solution readable; next-problem affordance, not an old answer card. No Next problem action or new model request was made.

## Validation failures and setup limits

- Root `npm run typecheck` is **not green**: 179 existing diagnostics. Stored comparison reports current=179, prior=179, new=0, removed=0, comparing file/code/message with whitespace-only message normalization and omitting shifted source offsets. Raw current receipt included. Baseline provenance/limits remain in #58/#61 receipts; no baseline/typecheck rerun in recovery and no byte-identical raw-diagnostics claim.
- Earlier core plugin builds failed on external symlink-resolved `html-to-image` and `smiles-drawer` input paths. Task-private dependency copies allowed the existing build scripts to finish; final core and authoring receipts included. No production build-script fix is claimed. Earlier webpack dev startup failed on `node:crypto`; retained raw `/tmp` evidence records it. Actual live audit used Turbopack. These are setup/bundler failures, not passing tests and not proven baseline-equivalent integration regressions.
- Recovery's first canonical GET failed because timeout teardown had removed task `node_modules`; the orphan server reported missing Next. Root lock bytes and all 1,260 installed hidden-lock metadata entries matched the source install (zero differences/extras). An approved private COW copy restored dependencies; existing owned server then returned HTTP 200. No install, source dependency mutation, server duplication or credential handling.
- No full suite, full production build, physical device, screen reader or native Electron run is claimed. Live full-app plugin HTTP/canonical persistence was not exercised; representative plugin capture/preparation/availability/recovery coverage is real-component browser plus repository tests. Carry that boundary into independent review rather than upgrading fixture evidence to full-app proof.

## Production hygiene, cleanup and remaining gates

Prototype primary source retained: `prototype/mobile-answer-card` = `e6f8b823253b336db9203e5a7c8a96d3f158178c`, including both audit/design artifacts. Targeted production source scan finds no prototype component/import/route activation; no throwaway implementation was promoted by #63. This evidence-only change adds no app route, fixture control or simulated submission to production.

Owned orphan server PID 27267 (next-server 27270; children 27910/27914), verified cwd/HEAD/port 3010, and Chrome PID 4957 (`/tmp/mobile-answering-63/live-chrome`) were reused, not duplicated. Chrome closed via Puppeteer Browser.close, then only owned server parent received TERM. PIDs absent and no port-3010 listener after cleanup. No unrelated process or original learner record touched; isolated synthetic data remains under `/tmp` for review. No server/watch/browser left running.

Physical-phone release matrix remains **NOT RUN**: actual device/browser/OS, keyboard and IME composition, long questions and structured plugin editors, thinking editing, pinned confidence/Submit above keyboard, safe-area/orientation/viewport behavior, and real 72px gesture sensitivity. Do not retune thresholds without explicit human approval. Record actual device/browser evidence before closing #63/#55. Fresh independent merger acceptance and later separate Standards/Spec review axes remain required. No separate reviewer-file gate was invented.

Both ticket-base→tip and full approved-base→tip whitespace checks are required and recorded in the final recovery artifact. Integration tip must be merged into this branch before handoff. Only intended #63 evidence is committed; no production fixes, staged residue, pushes or PRs.
