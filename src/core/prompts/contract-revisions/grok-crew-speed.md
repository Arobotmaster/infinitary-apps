# Crew speed reads each provider's offer, and Grok offers Fast

INF-13279 builds part grok-fast-build of INF-13274's approved plan: the captain asked for Fast on Grok models from a Grok subscription, chose "Offer Fast on every Grok model; each reply confirms it" for availability, and on INF-13278 chose "Build now with the measured cost line".
Crew speed was a Codex-only setting; each provider in the catalog now carries a typed speed offer (`src/shared/providers.ts`), and the served words read it, so a later provider joins without another rewrite.

What changed for the first mate:

- `update_task`'s `crew_speed` description ends with the offers line built from the catalog instead of Codex's Ultrafast cost alone: Codex offers Fast and Ultrafast with Ultrafast's draw, and Grok offers Fast with its 2× token rate and its measured draw of about 6× subscription credits on Grok 4.5 to 4.7.
- The Models crew-speed action's line (`app_change`, `inf:models:speed:set`) says it sets a model's speed for a provider that offers one, followed by each provider's speeds and cost line, in place of "one Codex model" and Codex's cost alone. Standard stays the default, and the first mate and Decisions stay Standard.

Homes: the `crew_speed` parameter's description and the speed action's line, each built from the one offer per provider in the catalog.
The `crew_speed` description grows by about 20 tokens of fixed context (characters / 4); the action line is served only when the first mate reads the Models actions.

Served sentences removed or altered (`node scripts/served-sentences.ts`):

1. tool update_task · crew_speed
   - Before: Ultrafast: 8× allowance/6× credits.
   - After: Offers: Codex Fast/Ultrafast (Ultrafast 8× allowance/6× credits); Grok Fast (2× token rate, about 6× subscription credits on Grok 4.5-4.7).
   - Mark: kept, with Codex's Ultrafast cost moved inside the offers line and Grok's Fast cost added beside it.
