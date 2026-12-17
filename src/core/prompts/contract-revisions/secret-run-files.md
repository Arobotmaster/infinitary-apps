# Secrets answers say where a run's files go

A session audit's finding, which the captain chose to build: a crewmate's script ran with a secret from its private copy, saved its pictures and music beside that copy, and lost them when the run ended, while its receipt said only that the program exited with status 0.
Nothing told the crewmate that the folder goes, so it could not have known to name another one.
The crew's `check` and the answer to `inject` now say, for a run whose script or file arguments start from private copies, that their folder is removed when the run ends with every file saved beside them, and that an absolute output folder named as an argument keeps files.
A run the task's own allowance covers starts its script where it is, so it hears none of this.
The receipt says how many files the run left in its private folder and that they were removed, as `filesRemoved` in `status`, with the same way to keep them, and in the crewmate's `secrets-use-ended` wake; it gives a number only, never a name, and a run that left none says nothing.

Each rule has one home: the words are host answers in `src/core/secrets/commandWords.ts`, read when asked or sent with the wake, and the crewmate's line at task start and every tool description are unchanged.
The fixed context does not grow.
