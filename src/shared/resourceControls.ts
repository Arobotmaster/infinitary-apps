import { z } from "zod";

export const antigravityIdleSchema = z.enum(["never", "5-minutes", "15-minutes"]);
export const worktreeCacheAgeSchema = z.enum(["none", "day", "week"]);
export const resourceControlsSchema = z.strictObject({
  antigravityIdle: antigravityIdleSchema,
  worktreeCacheAge: worktreeCacheAgeSchema,
});
export type ResourceControls = z.infer<typeof resourceControlsSchema>;

export const resourceControlEditSchema = z.union([
  z.strictObject({ antigravityIdle: antigravityIdleSchema }),
  z.strictObject({ worktreeCacheAge: worktreeCacheAgeSchema }),
]);
export type ResourceControlEdit = z.infer<typeof resourceControlEditSchema>;

export const DEFAULT_RESOURCE_CONTROLS: ResourceControls = {
  antigravityIdle: "never",
  worktreeCacheAge: "week",
};

export const ANTIGRAVITY_IDLE_MS: Record<ResourceControls["antigravityIdle"], number> = {
  never: Infinity,
  "5-minutes": 5 * 60_000,
  "15-minutes": 15 * 60_000,
};

const DAY_MS = 24 * 60 * 60_000;
export const WORKTREE_CACHE_MS: Record<ResourceControls["worktreeCacheAge"], number> = {
  none: 0,
  day: DAY_MS,
  week: 7 * DAY_MS,
};
