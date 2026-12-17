import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createActiveMarks } from "../../src/core/update/activeMark";
import { markActiveToday } from "./activeMark";
import { scratchDir } from "./scratchDirs";

describe("a check's data folder marked active today", () => {
  it("sends no mark that Pacific day, and only a day mark the next, never a second month", () => {
    const dataDir = scratchDir("inf-marked-today-");
    const clock = { at: Date.parse("2026-11-27T18:00:00Z") };
    markActiveToday(dataDir, clock.at);
    const marks = createActiveMarks(dataDir, () => clock.at);
    expect(marks.next()).toBeNull();
    // 11:30 PM on Nov 27 in Los Angeles is still the marked day.
    clock.at = Date.parse("2026-11-28T07:30:00Z");
    expect(marks.next()).toBeNull();
    clock.at = Date.parse("2026-11-28T18:00:00Z");
    expect(marks.next()?.value).toBe("day");
  });

  it("marks a data folder the launch has not made yet", () => {
    const dataDir = join(scratchDir("inf-marked-today-"), "not-yet", "made");
    const at = Date.parse("2026-12-14T20:00:00Z");
    markActiveToday(dataDir, at);
    expect(createActiveMarks(dataDir, () => at).next()).toBeNull();
  });
});
