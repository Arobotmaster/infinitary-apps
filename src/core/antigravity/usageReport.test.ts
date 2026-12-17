import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseGeminiLimits, parseUsageReport, spentUntil } from "./usageReport";

/**
 * Intent: INF-3776's approved plan - the Antigravity allowance shows the
 * Gemini group's limits from the program's own usage report, and a report
 * it cannot read shows no reading rather than a wrong one. The fixture is
 * the program's real answer to `agy -p /usage --output-format json`, with
 * its conversation id replaced.
 */

const REPORT = readFileSync("tests/fixtures/antigravity/usage-report.json", "utf8");
const NOW = Date.parse("2026-11-12T05:40:00Z");

describe("the Antigravity usage report", () => {
  it("reads the Gemini group's weekly limit as the plan's weekly window, leaving the other group out", () => {
    const windows = parseUsageReport(REPORT, NOW);

    expect(windows).toHaveLength(1);
    const [weekly] = windows ?? [];
    expect(weekly?.windowId).toBe("seven_day");
    expect(weekly?.status).toBe("allowed");
    expect(weekly?.utilization).toBeCloseTo(1 - 0.9783080220222473);
    expect(weekly?.resetsAt).toBe(Date.parse("2026-11-19T02:32:13Z"));
    expect(weekly?.at).toBe(NOW);
  });

  it("reads a spent Gemini limit as refused", () => {
    const spent = REPORT.replace("0.9783080220222473", "0");

    expect(parseUsageReport(spent, NOW)?.[0]).toMatchObject({ status: "rejected", utilization: 1 });
  });

  it("reads nothing from an answer that is not the usage report", () => {
    expect(parseUsageReport("", NOW)).toBeUndefined();
    expect(parseUsageReport("Please sign in", NOW)).toBeUndefined();
    const withoutGemini = JSON.parse(REPORT);
    withoutGemini.command.data.groups = withoutGemini.command.data.groups.slice(1);
    expect(parseUsageReport(JSON.stringify(withoutGemini), NOW)).toBeUndefined();
  });

  it("reads nothing, rather than throwing, when the groups or their limits are not lists", () => {
    // A malformed report keeps the last reading: it must never break the read.
    const groupsNotList = JSON.parse(REPORT);
    groupsNotList.command.data.groups = { gemini: true };
    expect(parseUsageReport(JSON.stringify(groupsNotList), NOW)).toBeUndefined();
    const bucketsNotList = JSON.parse(REPORT);
    for (const group of bucketsNotList.command.data.groups) group.buckets = { weekly: 0.5 };
    expect(parseUsageReport(JSON.stringify(bucketsNotList), NOW)).toBeUndefined();
  });

  it("leaves out a window whose name it does not know, even one an object carries itself", () => {
    // A window id goes to the quota store as text; only "weekly" is known.
    const unknown = JSON.parse(REPORT);
    for (const group of unknown.command.data.groups) {
      group.buckets = ["constructor", "toString", "five_hour"].map((window) => ({
        ...group.buckets[0],
        window,
      }));
    }
    expect(parseUsageReport(JSON.stringify(unknown), NOW)).toBeUndefined();
  });
});

/**
 * Intent: INF-14321 - an Antigravity account is held only when the
 * program's own usage report shows a Gemini limit with nothing left and its
 * reset still ahead, and then until the latest such reset, whatever the
 * limit's window is called. A bounded check: every report of up to two
 * Gemini limits beside one limit of the other group, over each kind of left
 * and reset the report can carry, built on the program's real capture.
 */
describe("when a spent Antigravity allowance comes back", () => {
  const LEFT: unknown[] = [0, -0.01, 0.0001, 0.5, 1, "0", undefined];
  const RESET: (number | string | undefined)[] = [
    NOW - 60_000,
    NOW,
    NOW + 2 * 3_600_000,
    NOW + 100 * 3_600_000,
    undefined,
    "soon",
  ];
  const WINDOW = ["weekly", "five-hour-as-yet-unseen"];
  type Limit = { left: unknown; reset: number | string | undefined; window: string };
  const LIMITS: Limit[] = LEFT.flatMap((left) =>
    RESET.flatMap((reset) => WINDOW.map((window) => ({ left, reset, window }))),
  );

  function bucket(limit: Limit) {
    return {
      id: "bucket",
      name: "Limit Remaining",
      window: limit.window,
      ...(limit.left !== undefined ? { remaining_fraction: limit.left } : {}),
      ...(limit.reset === undefined
        ? {}
        : {
            reset_time:
              typeof limit.reset === "number"
                ? new Date(limit.reset).toISOString().replace(".000Z", "Z")
                : limit.reset,
          }),
    };
  }

  function report(gemini: Limit[], other: Limit) {
    const value = JSON.parse(REPORT);
    value.command.data.groups[0].buckets = gemini.map(bucket);
    value.command.data.groups[1].buckets = [bucket(other)];
    return JSON.stringify(value);
  }

  /** The rule worked out from the case's own values: a numeric left at or below zero, a time reset after now. */
  function expected(gemini: Limit[]): number | undefined {
    const resets = gemini.flatMap((limit) =>
      typeof limit.left === "number" &&
      limit.left <= 0 &&
      typeof limit.reset === "number" &&
      limit.reset > NOW
        ? [limit.reset]
        : [],
    );
    return resets.length > 0 ? Math.max(...resets) : undefined;
  }

  it("answers the latest reset among spent Gemini limits, over every report of up to two of them", () => {
    let cases = 0;
    const others = [LIMITS[0] as Limit, { left: 1, reset: NOW + 3_600_000, window: "weekly" }];
    const geminiSets: Limit[][] = [[], ...LIMITS.map((limit) => [limit])];
    for (const first of LIMITS) for (const second of LIMITS) geminiSets.push([first, second]);
    for (const gemini of geminiSets) {
      for (const other of others) {
        const limits = parseGeminiLimits(report(gemini, other));
        const answer = limits ? spentUntil(limits, NOW) : undefined;
        if (answer !== expected(gemini)) {
          throw new Error(`${JSON.stringify({ gemini, other })} answered ${answer}`);
        }
        cases += 1;
      }
    }
    expect(cases).toBe(2 * (1 + LIMITS.length + LIMITS.length ** 2));
  });
});
