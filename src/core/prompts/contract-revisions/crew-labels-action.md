# The crew labels choice

The captain asked to turn the crew model names switch into a choice of what each crewmate's label shows: its model, its task's key, or a short title of a few words, and approved INF-13224's plan, whose part crew-label-choice adds Off and raises the threshold to 12 crew in one orbit.

What the first mate is now told:

- A new `crew-labels` action line: what each crewmate's label in the crew animation shows, when asked, model (the default), key, short or off, and that labels show only while one orbit holds 12 crew or fewer.
- The `crew-model-names` line, which panels still read and change, now reads "Show or hide the crew labels, kept for panels; use crew-labels to choose what they show." where it read "Show or hide crew model names when asked."

The rule's one home is the `crew-labels` catalog line; the older line points to it.

Altered served sentences (an action catalog line, which `node scripts/served-sentences.ts` lists none of):

1. First mate, the `crew-model-names` action line: "Show or hide crew model names when asked." now reads "Show or hide the crew labels, kept for panels; use crew-labels to choose what they show." Mark: kept (it still shows or hides the labels, and names the choice beside it).

Cost: the action catalog grows by about 60 tokens.
