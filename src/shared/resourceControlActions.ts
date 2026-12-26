import type { ActionLine } from "./actionLine";
import { resourceControlEditSchema, resourceControlsSchema } from "./resourceControls";

export const resourceControlLines = {
  "resource-controls": {
    area: "general",
    tier: "asked",
    change: "inf:retention:resource-controls:set",
    current: "inf:retention:resource-controls:get",
    fields: ["antigravityIdle", "worktreeCacheAge"],
    value: resourceControlEditSchema,
    line: 'Set one General resource control when asked: antigravityIdle is "never" (off), "5-minutes" or "15-minutes"; worktreeCacheAge is "week" (the default), "day" or "none" (off). Shorter cache retention clears reusable working copies sooner, not active copies or saved work.',
    toRequest: (value) => [value],
    readValue: (current) => resourceControlsSchema.parse(current),
    trailOf: ([request], result, before) => {
      const edit = resourceControlEditSchema.parse(request);
      const previous = resourceControlsSchema.parse(before);
      const next = resourceControlsSchema.parse(result);
      const setting = "antigravityIdle" in edit ? "antigravityIdle" : "worktreeCacheAge";
      const from = previous[setting];
      const to = next[setting];
      return from === to ? null : { setting, from, to };
    },
    settlesAs: ({ setting, from, to }) => ({ target: String(setting), from, to }),
    // i18n-exempt: the operation's saved title uses English, like other catalog lines.
    done: ({ setting, to }) =>
      `${setting === "antigravityIdle" ? "Antigravity idle timeout" : "working copy cache retention"} set to ${String(to)}`,
  },
} as const satisfies Record<string, ActionLine>;
