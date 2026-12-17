# A required action another task does is dropped with replaced_by

INF-6496 planned how a step card comes down when another task already does its work; the captain chose "Approve and build" on its plan card, and this is the plan's fourth part.
In that incident the first mate tried to settle the step through a drop with `replaced_by`, was refused, and fell back to a plain drop, which left any task waiting on the step blocked by a dropped task.
The close guard's refusal and `settle_task` done's refusal for a required action already name the way that works, a drop with a reason and `replaced_by`, so a refused call recovers.
Until now the way was said only in those refusals and in a required action's own conversation, so a first mate meeting the case elsewhere learned it only after a refusal.

What changed for the first mate:

- `update_task`'s description now says `replaced_by` also covers a required action another task already does.

Home: the `update_task` tool description, the one home of how a drop names its replacement.
The description grows by about 9 tokens of fixed context (characters / 4).

Served sentences removed or altered (`node scripts/served-sentences.ts`):

1. tool update_task
   - Before: Use replaced_by for replacement, settle_task for started work.
   - After: Use replaced_by for replacement, including a required action another task already does; settle_task for started work.
   - Mark: kept, with "including a required action another task already does" added, since a required action is the one kind of task whose drop with a replacement is not obvious from the rest.
