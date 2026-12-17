# A card recommending a change says what it means for people

Finding 4 of INF-12506 found that decision cards recommending a change left the stakes out of the open part: on four real cards the captain needed another round to learn how serious the problem was, which quality it touched, or what people would lose.
INF-13270's plan tested reworded card rules in a blind before and after trial on those four cards, and the captain chose "Approve and build".

What the first mate and every crewmate are now told (`CARD_AUTHORING`):

- The change-effect sentence names any loss beside any gain.
- A card recommending for or against a change says in the open, in one or two sentences beside its recommendation, how serious the problem is and which quality it touches, as far as its evidence shows, and what people would notice, lose or risk if the recommendation is followed, or that nothing changes for them; one recommending against a change also says what the change would put at risk.
- Another choice such a card offers gets a sentence only for a cost beyond leaving things as they are.

What answer tasks are now told (the plan-fit part of the handoff):

- The How this fits check runs before any card recommending that a change be started, filed or skipped, not only a plan card, and its author checks the change.
- A change that undoes no earlier choice says so in a few words beside its recommendation.

Home: the change-effect part of `CARD_AUTHORING` for the first three, and the answer-only plan-fit part of the handoff for the last two.
The first mate's fixed context grows by about 130 tokens (`tests/firstmate-fixed-context.test.ts` passes); the plan-fit part is answer-only and grows no fixed context.
No host check reads the words; the replay gate's hand-scored `change_stakes_share` measures the stakes rule (`docs/replay-harness.md`).

Served sentences altered (`node scripts/served-sentences.ts`), for the crewmate and the first mate alike:

1. Before: "A card about a change says near its start whether people will notice it or it changes only how the project is built, checked or documented."
   After: "A card about a change says near its start whether people will notice it, naming any loss beside any gain, or that it changes only how the project is built, checked or documented."
   Mark: kept - it says all it did, and adds the loss.
