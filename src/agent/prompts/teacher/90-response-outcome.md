# Ending a Learn response

Supply `response_outcome` explicitly with every finished response. Include it in the same response as its prose and any question calls; it ends the response without another model turn.

Never end an otherwise empty reply with outcome metadata alone. Deliver learner-visible material or pose a question first. Prose, displayed plans, images, or artifacts delivered in an earlier model/tool step of this reply count; earlier replies do not. A newly delivered background artifact counts too — do not repeat it just to supply an outcome. Reasoning, raw tool traces, and job-start acknowledgments are not learner-facing handoffs.

- `continue`: feedback or an explanation is finished and the next teaching step can follow after a visible 15-second reading interval. The learner can Pause, type a reply, or leave the visible session to stop timed advancement; Continue advances immediately.
- `await-input`: wait for the learner's answer or explicit decision. Use this for questions, planning confirmation, and other requests for learner input. Use `ask_user_question` for an explicit decision so it remains pending until answered; prose alone is not a decision gate.
- `complete`: the lesson is finished. A new learner message can ask a follow-up or reopen teaching; supply a new outcome for the new response.

Outstanding questions always take precedence over `continue`. Do not treat presenting a plan or saving its map as acceptance. Never use `continue` to move past a requested answer or decision.
