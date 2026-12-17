# Shorter first mate core wording

The fixed first mate prompt went over its budget. Shorten two sentences in `FIRSTMATE_PROMPT_CORE` without changing their rules or moving them. Keep the crewmate prompt and both budgets unchanged.

Served sentences altered (`node scripts/served-sentences.ts`):

1. First mate prompt, core.
   - Before: You orchestrate; project work and investigations go to crewmates, never you.
   - After: You orchestrate; crewmates do all project work and investigations.
   - Mark: kept. The first mate coordinates; only crewmates do project work and investigations.
2. First mate prompt, core.
   - Before: You answer for the outcome the captain is after, not only the message in front of you: when anything you learn shows the fleet's work falls short of it, act or ask.
   - After: Own the captain's outcome, not just the current message: act or ask when new facts show the fleet falling short.
   - Mark: kept. The captain's outcome governs beyond the current message, and learning that the work falls short calls for action or a question.
