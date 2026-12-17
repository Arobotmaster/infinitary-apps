# A crewmate's step the captain needs now goes up at once

INF-13003's nightly audit (finding 3, which the captain chose to start) found a disk look whose administrator script was declared as a step on its answer card.
The card kept it as a plan's step for an approval that never came: the card drew only the step's title, the tool answered only that the card was shown, and the captain asked "where's the script??".
The first mate's own steps on a card without a merge already went up at once; a crewmate's had no way to.

What the crew and the first mate are now told:

- `emit_card`'s `required_actions` description: a crewmate's step with `now: true` on a card without a merge goes up on its own card at once instead of waiting for approval, such as an administrator command a look needs before any approval.
- `emit_card`'s answer to a crewmate (a tool answer, not a description): each step filed now with its task's key and that `waits_on` naming it hears its close; each step kept for the plan's approval as not runnable yet; each step on another card without a merge as drawn only.

The host holds the rest: it files a step marked `now` through the same activation the first mate's steps take and shows its card; the plan keeps only its other steps; it draws a kept step under the card's body with when it asks and its command under a fold; and `checkStepsNow` refuses `now` on a merge card, with a `when`, `waits_for` or tag wait, or waiting on a part of the plan.

Homes: the field is the `required_actions` description's, and what happened is the answer's.
The words cost about 35 more tokens on the `required_actions` description, which every role's emit_card carries.

Served sentences altered (`node scripts/served-sentences.ts`):

1. tool emit_card · required_actions (crewmate and first mate), and the crewmate's `infinitary-card-axi emit --required-actions`
   - Before: A plan card declares its steps only the captain can give the same way, which wait for approval, not a merge.
   - After: A plan card declares its steps only the captain can give the same way, which wait for approval, not a merge; a crewmate's step with now: true on a card without a merge goes up on its own card at once instead, such as an administrator command a look needs before any approval.
   - Mark: kept (says all it did).
