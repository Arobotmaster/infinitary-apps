# Record a wait a step's thread reveals

Outside issue #1353: a step card for something only the captain could do kept its first words and its confirm button after its thread established that a workflow had to succeed first.
The step-reply guidance told the first mate to answer in the thread, repair after It failed, drop and never confirm, but never to record a wait the thread revealed, so it answered and stopped.
GitHub's run events could also only say a run failed or finished, so a step held on a run came back after a failed run as after a passing one.

What the first mate is now served:
- The step-reply guidance (`requiredActionGuide`, the context's `about` under a step's card) gains two sentences: when the thread shows the step must wait for something first, record that wait this turn, as the outside-actions guide says, with `link_tasks` blocks from the task that does or watches that work, or `update_task` hold with `on_event` naming an event that tells only the outcome it needs, such as a run that succeeds, for a run not yet started, while a run already going or to be re-run takes the link from a crew task watching it; and when the captain should read that wait on the card, name it in the step's words with `update_task` `revise_required_action`. About 90 tokens, served only on a turn about a step's card.
- The refusal a first mate's `emit_card` meets when it would rewrite a step's card names the same two ways instead of "revise the declaration on its source card". Its hold clause reads "for an outside event still to come". A crewmate's refusal names `revise_required_action` and says a wait the step needs goes in its report.
- GitHub's integration tells a third run event, "A workflow run succeeds" (`workflow_run_succeeded`), with the same filters: a run is told once when it ends with the conclusion success and never when it ends any other way. Each of the three run events' descriptions gains one sentence: only runs created after the rule starts listening are told, and a re-run keeps its run's creation time, so a run already going then, or a later re-run of one, may never be told. Its words reach the first mate wherever the integration's events are listed.

Each rule's one home is the step-reply guidance; the refusal points back to it. The core, the guides and every tool description are unchanged, so the fixed context does not grow.
