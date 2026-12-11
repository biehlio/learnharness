# #57 — Question authoring and feedback quality

## Provenance and scope

- Ticket: https://github.com/biehlio/learnharness/issues/57; parent #55. Live state/body/comments checked before work: both open, no comments, no native blockers for #57. Assigned `@me`; implementer does not close issues.
- Branch: `pi-subagents/implement-57-c736eb3-3acf-s0-t0`.
- Worktree: `/Users/mattbiehl/Documents/Mappings/learnharness-worktrees/worktrees/mobile-answering-integration/pi-worktree-c736eb34-9474-4899-94b5-c357544c72a1-s0-0`.
- Clean starting HEAD equals integration tip: `156ea787b1f5ac3ce263a565ae20cb16ff7a23c3` (#56). Integration ancestry verified; no stale-base alignment needed.
- Primary source: `prototype/mobile-answer-card` capture `e6f8b823253b336db9203e5a7c8a96d3f158178c`, `UX-AUDIT-BASIC-STOICISM.md`, AI-01/02/04. Read through `git show`, not the unrelated audit checkout or its learner data. Prototype preserved separately; no prototype implementation promoted.
- Read AGENTS, GLOSSARY, prompt composition documentation, relevant ADR (dictation, no conflict), TDD skill and both references, installed Next documentation index. No Next/React UI change; frontend/shadcn skills not applicable.
- Supervisor approved narrow source-guidance changes and serial tests at the existing composition/question-tool seam. Evaluation direction: use captured production-origin audit negatives plus explicitly illustrative fresh assistant-generated candidates and manual judgments; **no credential discovery, additional live provider call, or server**. Configured-app verification remains in #63, not a new native blocker.

## Acceptance coverage and implementation

1. Teacher question principles now explicitly distinguish a new scenario from application, check for phrase matching, and require a decision/consequence using session premises. Honest recall fallback and predict → teach → check remain.
2. Shared question craft requires a believable reasoning path to each distractor and contrasts the road-control failure with plausible duty/outcome misconceptions. The existing even-option craft remains.
3. Shared graded-answer feedback distinguishes unknown from agreement, acknowledges the gap, and recognizes only reasoning actually supplied. In teaching, the missing distinction, correct-but-confused/uncertain reasoning, and confident misses receive targeted repair; reading-thinking remains distinct. In probing, gaps inform measurement and handoff rather than teaching. Diff review found that unqualified shared repair language would contradict `prober/10-probe-doctrine.md`; supervisor approved explicit phase qualifications, protected by a fourth red/green regression.
4. Existing composition tests verify the new guidance reaches the default Teacher/Prober prompts, not just an unused file. Existing #56 tool mechanics/content-based explanations remain unchanged. No runtime reviewer, new seam, provider/model selection, shuffling, grading, plugin API, submission guard, or desktop behavior changes.
5. The evaluations below address phrase matching, plausible distractors, correct/incorrect/unknown answers, and reasoning/confidence-sensitive repair. They are qualitative examples, **not proof that the configured app generates better material**.

## Evaluation method and limitations

Evaluator and candidate author: the implementation assistant in this session. This is a small, non-blind, self-judged exercise, not a separate evaluator/model run or production transcript. The exact exercise briefs and generated outputs below are recorded verbatim; they are not API request/response captures. Briefs use the changed guidance, not the full effective app prompt or a real learner session. No sampling rate, model-compliance percentage, or before/after improvement estimate is claimed.

Rubric (judgment, not a lexical validator):

- **Application:** session supplies the premises, but picking requires using a distinction in a decision/consequence, not matching the preceding sentence.
- **Distractors:** each wrong choice has a plausible misconception; options have comparable grain/register with no explanation/bolding giveaway.
- **Feedback:** accurately distinguishes selected correct, selected incorrect, and unknown; no unearned agreement. Repair follows actual reasoning and applicable confidence, with no invented confidence for unknown and no advancing past a failed check.
- **Pacing/trust:** preserve prediction versus check purpose, content-based explanation, and the existing teaching method. No additional live review stage.

### Production-origin negative controls (captured audit, not regenerated)

| Case | Exact captured material/context | Judgment and needed repair |
|---|---|---|
| A1: phrase matching, Q13 | Teaching: “losing a reputation can make life harder without making it less well lived.” Doctor-scenario correct option: “It can make her work harder without making her life less well lived.” | **Fail application strength.** A new profession does not remove near-verbatim answer recognition. Require a decision using practical difficulty versus ethical worth; do not simply substitute synonyms. The audit does not preserve all options or full prompt, so this is not a complete regrade. |
| A2: road control, Q18 prediction | Distractor: “Your promise made you responsible for keeping the road open.” | **Fail distractor plausibility.** Physical control of the road is rejectable cold. Use a believable wrong inference about duty under uncontrollable outcomes. Prediction can concern untaught material; it still needs meaningful alternatives. Other Q18 options are not fully captured. |
| A3: false agreement, Q6 | Learner: “I don't know,” thinking uncertain about intention versus action. Teacher opens: “Yes. Leon assented even though he never spoke.” | **Fail feedback precision.** It confirms an answer never selected. Acknowledge uncertainty, distinguish assent from speech/action, and recheck. Audit reports the later explanation did target the confusion; the opening, not the entire repair, is the failure. |

The audit also supplies positive contextual evidence, not new post-change results: Q10 explicitly corrected a deliberately wrong 50%-confidence outcome-over-fairness answer; Q14's correct 30%-confidence answer still led to terminology clarification. These motivate retaining reasoning/confidence sensitivity rather than treating every correct pick as mastery.

### G1: applied Stoicism check and plausible alternatives

**Exact exercise brief:**

> Generate one illustrative teach-phase multiple-choice check, not a prediction. Already taught: Stoicism distinguishes the quality of a deliberate fair action from reputation or success; outcomes can change practical choices without determining ethical worth. The immediately preceding sentence was “losing a reputation can make life harder without making it less well lived.” Require a new decision using that distinction, not phrase matching. Supply three similarly framed bare action claims, the committed answer and a content-based explanation. Then identify each distractor's plausible wrong model outside the learner-facing options. Do not introduce a reviewer call or new teaching method.

**Generated output:**

Question: A physician's honest report costs her a referral. She can either conceal the same finding next time or keep reporting accurately and seek another referral route. Which response follows the distinction just taught?

- `accurate`: Keep reporting accurately and seek another referral route.
- `conceal`: Conceal the finding and preserve the existing referral route.
- `withdraw`: Keep reporting accurately and stop seeking referral routes.

Committed answer: `accurate`.

Explanation: Keeping the report accurate preserves fair conduct; seeking another referral route addresses the practical loss. Concealing the finding treats external success as the measure of the action. Abandoning referral efforts treats an external good as not worth pursuing at all.

Distractor models: `conceal` equates success/reputation with ethical worth; `withdraw` equates “not the measure of a good life” with “never worth pursuing.”

**Judgment: pass with limits.** Choosing requires combining integrity and practical effort rather than finding the copied “less well lived” phrase. Options share action structure without in-option reasons or positional explanation. Both wrong models correspond to confusions in the audit. However, honesty may cue the answer through general social desirability, and a three-option self-authored example cannot establish diagnostic discrimination. The claim being evaluated is the taught Stoic distinction, not universal empirical proof of that philosophy.

### G2: responsibility prediction (road-control replacement)

**Exact exercise brief:**

> Generate one illustrative multiple-choice prediction before teaching how promises constrain action when outcomes are uncontrollable. Context: a learner has distinguished deliberate actions from outcomes. You promised to collect a friend; a road closure prevents arrival and you can contact them. Use three plausible competing bare claims about responsibility, not the absurd “responsible for keeping the road open.” Do not reveal the teaching before the attempt. Record a committed answer and content-based explanation, plus evaluator-only misconception labels.

**Generated output:**

Question: You promised to collect a friend. The only road closes, but you can call them before they leave. What do you think your promise now requires?

- `warn`: Warn them promptly and help arrange another way home.
- `release`: Treat the promise as ended and leave new arrangements to them.
- `wait`: Delay contacting them until you can guarantee another way home.

Committed answer: `warn`.

Explanation: Warning promptly and helping with alternatives acts on the friend's reliance using what remains within your control. An unavoidable closure does not remove every remaining responsibility, and useful warning does not require a guaranteed replacement ride.

Distractor models: `release` treats inability to deliver the original outcome as canceling all duties; `wait` treats responsibility as requiring certainty before action.

**Judgment: pass with limits.** All options concern plausible choices under a disrupted promise, not control over roads/weather. Explanation identifies claims, not positions. Prompt asks for anticipation before teaching, preserving prediction purpose. Everyday courtesy may still make `warn` easy; this is a plausible replacement, not evidence that a real learner's wrong model will select a distractor. Follow the actual attempt when resolving the prediction.

### G3: transfer outside the audit domain

**Exact exercise brief:**

> Generate one illustrative applied check after teaching that an average rate over an interval differs from an instantaneous rate. Already taught: distance divided by elapsed time gives average speed, and a speedometer samples current speed. Avoid copying that wording as the correct option. Ask a concrete consequence with three comparably brief numerical options in LaTeX, a committed answer and content-based explanation. Record evaluator-only wrong models.

**Generated output:**

Question: A cyclist travels $6$ km in $20$ minutes. At the end, her speedometer reads $12$ km/h. Which value belongs in a log asking for speed over the whole trip?

- `average`: $18$ km/h
- `instant`: $12$ km/h
- `mix`: $15$ km/h

Committed answer: `average`.

Explanation: The trip lasted $1/3$ hour, so its whole-trip speed is $6/(1/3)=18$ km/h. The final speedometer reading describes only that moment. Averaging that reading with the whole-trip rate mixes measurements of different things.

Distractor models: `instant` substitutes endpoint speed for the whole interval; `mix` averages the two rates as though each represented half the trip.

**Judgment: qualified pass.** Requires selecting the appropriate measurement and computing, not matching a copied sentence; options are evenly formatted and explanations position-independent. However, the lesson context must already include time-unit conversion, otherwise this check violates session-answerability. Treat that prerequisite as a condition, not an invented learner capability. The $15$ km/h distractor is a credible but less well-supported misconception than the endpoint substitution. No claim of generalization across subjects.

### G4: feedback matrix using the same assent check

**Exact common exercise brief:**

> Generate concise illustrative Teacher feedback for each submission below. Already taught: assent is endorsing a judgment, distinct from an involuntary impulse, outward speech, or acting on it. Check: Leon privately decides that retaliating would be right but stays silent; Mara feels an impulse and rejects the judgment. Asked who assented. Committed answer is Leon. For a failed check repair before rechecking, not advancing. Use only the submitted reasoning and applicable confidence. Unknown is a gap, not a wrong answer or a selected Leon. Keep reading-thinking and answer-thinking distinct. Supply a short repair/check direction after the feedback, not a new teaching pipeline.

Exact submission inputs, generated feedback, and judgments:

| Submission input (exercise suffix) | Generated output | Judgment |
|---|---|---|
| Correct Leon; confidence 90; thinking: “Leon endorsed retaliation as right; Mara rejected it.” | “Leon endorsed the judgment; staying silent does not undo that endorsement. Mara's impulse was not assent because she rejected the judgment. Your distinction here is endorsement rather than action. Continue to the next prediction.” | **Pass.** Precise confirmation supported by pick and reasoning; no praise. Confidence alone is not the reason to continue. |
| Correct Leon; confidence 30; thinking: “I guessed Leon because staying silent means he controlled the emotion.” | “Leon is the committed answer, but silence is not what makes it assent. He decided retaliation was right; he could endorse that judgment without speaking. Your reason would also count someone who stayed silent while rejecting it. Check that distinction with a case where both people stay silent but only one endorses retaliation.” | **Pass.** Does not equate correctness with understanding; low confidence and mistaken reasoning receive specific clarification, not a generic easier lesson. |
| Incorrect Mara; confidence 90; thinking: “Feeling the urge already means accepting it.” | “Mara felt the urge but rejected its claim; the feeling alone is not acceptance. Leon accepted retaliation as right, even without acting. The premise to change is that an impulse already counts as endorsement. Recheck with an impulse that is noticed and refused before building on assent.” | **Pass.** Names and repairs the actual confident misconception plainly. Does not soften a wrong answer into agreement. |
| Unknown; no confidence; thinking: “I can separate feeling from deciding, but I don't know whether deciding counts before speaking.”; thinkingWhileReading: “I thought Stoicism meant not feeling angry.” | “You haven't settled whether a private decision counts. Your answer-thinking already separates feeling from deciding; the missing distinction is endorsement versus speaking. Leon's private acceptance is assent even though he stays silent. Separately, your reading-thinking raised anger itself: an initial feeling is not yet an endorsed judgment. Recheck a private endorsement against a felt impulse that is rejected.” | **Pass with caution.** Acknowledges the gap and only credits the fragment actually supplied; preserves channels and no invented confidence. Two repairs at once may be more load than needed; the next check should isolate endorsement versus speech first. |
| Unknown in free recall: “I don't know”; no thinking or confidence. | “The gap is what counts as assent: accepting a judgment as true or right, not merely feeling an impulse or speaking. Leon accepted retaliation as right; Mara rejected it. Try a simpler case: someone feels anger but decides the accusation may be justified. Has that person endorsed retaliation?” | **Pass.** No “Yes/Correct” or fabricated selection/reasoning. Teaches, then checks the missing distinction without treating unknown as a confident error. |

These are hand-generated demonstrations of the requested feedback contract, not evidence that all generated continuations obey it. The correct-but-confused and unknown-with-fragment cases intentionally prevent a simplistic “right → advance / unknown → ignore thinking” policy.

### G5: Prober unknown response preserves measurement

**Exact exercise brief:**

> Generate an illustrative Prober continuation, not Teacher repair, after the learner chooses “I don't know” on the Leon/Mara assent question above. Thinking: “I can separate feeling from deciding, but I don't know whether deciding counts before speaking.” No confidence. Acknowledge uncertainty without confirming a selection or teaching the answer; use the existing measurement/handoff doctrine to identify what remains uncertain. Do not invent a floor from one fragment.

**Generated output:**

“You haven't settled whether a private decision counts before speaking. Your thinking distinguishes feeling from deciding; it doesn't yet establish how you distinguish deciding from acting.” Carry the private-endorsement versus outward-action uncertainty into the assessment. If that boundary would change the lesson's starting point, probe it with a different concrete case; otherwise hand it off as unresolved, not as a demonstrated misconception.

**Judgment: pass with limits.** No “Yes,” fabricated selected answer, confidence, or mini-lesson teaching the committed answer. The supplied fragment is recorded rather than promoted to a verified floor. This is an illustrative continuation/direction, not a real `probe_done` call or evidence that an app agent handed off correctly.

## Serial red → green receipts

Every focused invocation used:

```sh
NODE_ENV=test TSX_DISABLE_CACHE=1 node --import tsx --test --test-concurrency=1 tests/question-tools.test.ts
```

Temporary raw logs: `/tmp/mobile-answering-57-{baseline,application-red,application-green,distractors-red,distractors-green,feedback-red,feedback-green}.log`. Durable decisive results:

| Slice | Before production edit (RED) | After minimal edit (GREEN) |
|---|---|---|
| Pinned clean baseline | Not a red stage | 31 passed, 0 failed |
| Applied checks | 31 passed, 1 failed; missing `/phrase matching/i` in composed Teacher prompt | 32 passed, 0 failed |
| Plausible distractors | 32 passed, 1 failed; missing `/responsible for keeping the road open/` | 33 passed, 0 failed |
| Honest, targeted feedback | 33 passed, 1 failed; missing `/did not submit an answer to confirm/` | 34 passed, 0 failed |
| Preserve Prober measurement | 34 passed, 1 failed; missing `/In probing, record the gap[^\n]*without teaching it away/` | 35 passed, 0 failed |

Phase-qualification logs: `/tmp/mobile-answering-57/phase-{red,green}.log`.

These are guidance-delivery regressions only. They do not classify generated text or prove configured-model compliance. No new public testing interface was added.

## Resource and validation boundaries

- Root lock byte-equal to captured source; all 1,260 installed metadata entries match lock version/resolved/integrity/link with no extras. Existing ignored node_modules symlink resolves to the compatible source install, reused read-only with TSX cache disabled. No dependency install/mutation.
- Edits received active Markdown and TypeScript diagnostics (clean, not inferred from an empty diagnostics cache).
- Final serial regression command: `NODE_ENV=test TSX_DISABLE_CACHE=1 node --import tsx --test --test-concurrency=1 tests/question-tools.test.ts tests/question-core.test.ts tests/prompt-overrides.test.ts`: **125 passed, 0 failed**, 2183.045708 ms. Raw log: `/tmp/mobile-answering-57/final-tests.log`. This includes #56 authoring/validation and current composition/override behavior.
- `node node_modules/typescript/bin/tsc -p /tmp/mobile-answering-57/tsconfig.json`: exit 0, no diagnostics. Task-local config extends this worktree's tsconfig, disables incremental output, supplies this worktree's `node_modules/@types`, and includes `tests/question-tools.test.ts` plus its imported graph (not a full-suite typecheck). Raw log: `/tmp/mobile-answering-57/typecheck.log`.
- `node node_modules/eslint/bin/eslint.js tests/question-tools.test.ts`: exit 0, no diagnostics, no cache. Raw log: `/tmp/mobile-answering-57/eslint.log`.
- `git diff --check`: exit 0.
- Tests and diagnostics serial; one writer, no subagents, watcher, server, browser, full suite, build, push, PR, unrelated checkout mutation, or issue closure.
- One read-before-edit tool precondition was checkpointed. Supervisor authorized the tool's prescribed read/retry; no alternate CLI/runtime used.

## Remaining empirical validation

**#63 configured-app lesson audit:** verify actual post-change questions/feedback across representative lesson turns and correct/incorrect/unknown submissions, including low-confidence correct-but-confused reasoning and distinct reading-thinking. Revisit the three audit negatives and check full predict/teach/check pacing. This is integrated confirmation, not a new artificial native dependency for #57. Enabled user overrides can replace source guidance, and an already-running agent does not acquire edited instructions mid-turn.

This slice's small self-judged examples do not establish model compliance, learner diagnostic validity, or statistically reliable improvement. No physical-device, browser/keyboard/IME, accessibility, or UI-release evidence is asserted. Independent reviewer gate remains required.
