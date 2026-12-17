# Cards name computers

INF-14374's approved plan, part served-names: the captain may control the first mate from another computer's window or a phone, and there "this computer" read as the computer they were using, while the first mate meant its own.
What the first mate and every crewmate are told now:

- The card authoring text (`src/core/prompts/cardContract.ts`, read by every author) says that on cards, replies and reports a computer goes by its own name, never "this computer" or "here", since every window and the phone show the same words; before a name is known, "the computer where your first mate lives"; and the captain's own device is the computer or phone whose window they used.
  Its one home is that shared card authoring text.
- The `captain_at` context line for a computer that controls this one says the captain wrote or clicked "from that computer's window", since the rest of the first mate's text means its own computer by "this computer".
- The first mate's own computer goes by one name in its served text: the `move-space-asked` wake says "this computer" instead of "the computer you live on", the `move_task` description says "this computer" instead of "this Mac" and "the first mate's computer", and `app_change`'s window refusals say "computer" instead of "Mac", since a computer that controls this one may run Windows or Linux.
- A crewmate on a work computer reads personal instructions as the instructions of the user it works for, not "the user of this computer".

Both prompts grow by about 70 tokens, inside both fixed-context budgets.

Served sentences altered (`node scripts/served-sentences.ts`), first mate:

1. `move_task`: "Moves started work to another work computer or this Mac at a safe pause: ..." - kept, with "this computer" for "this Mac".
2. `move_task`: "... continues from the commit the first mate's computer holds." - kept, with "this computer" for "the first mate's computer".

The wake, context line, refusals and personal-instructions heading are not in the counted fixed text; each says all it did, with the computer named as above.
