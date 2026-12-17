# The merge wake names the step cards a merge raised

Part 2 of INF-6496's plan, the captain's "Approve and build".
A merge raised a required action whose work an open task already did, and the first mate never connected the two: the settled wake named only the merge's after-merge steps, and a merge with none sent no wake at all, so the captain had to press Decline on the step's card.

What the first mate is now told:

- The settled wake and the first mate's own `settle_task` result name each still-open required action the merge raised, by its task's key and title, and say: "If another task already does one, drop it with update_task drop and replaced_by naming that task."
- A merge that raised a required action wakes the first mate even when it filed no after-merge step and freed no work.

Home: the settled wake (`afterMergeWords`, `src/core/orchestrator/deliveryWakes.ts`), which the `settle_task` result shares.
No fixed context changes: the words ride only a wake or a tool result after such a merge.
No served sentence is removed or altered.
