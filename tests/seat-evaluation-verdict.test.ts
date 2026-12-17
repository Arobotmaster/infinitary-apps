import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  malformedAfterHelp,
  type SeatCaseRuns,
  seatEvaluationVerdict,
} from "../scripts/evals/armVerdicts.ts";
import type { ShellCall } from "../scripts/evals/commandShell.ts";

// Intent: INF-10099 - the first mate's live evaluations in both modes are read by a pass rule
// written before the run, and no case may pass less often with commands. The rule is the one its
// proposal words: an overall bound, fresh runs for a case that fell behind, and a limit on malformed
// calls after help. The expected readings are worked out by hand from the recorded runs.

const recorded = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "fixtures", "seat-evaluation", "recorded-rounds.json"),
    "utf8",
  ),
) as { cases: SeatCaseRuns[]; stalledRun: { results: { shell?: ShellCall }[] } };

/** The recorded runs with the modes exchanged: on record commands passed more often than tools. */
const exchanged = recorded.cases.map((c) => ({ ...c, tools: c.commands, commands: c.tools }));

const FLAGGED = "approvalHandoff/settings-capture";

/**
 * The recorded runs with settings capture read from its second recorded run on: commands passed 3
 * of those six runs and tools all 6, three behind.
 */
const flaggedRound = recorded.cases.map((c) =>
  c.id === FLAGGED ? { ...c, tools: c.tools.slice(1, 7), commands: c.commands.slice(1, 7) } : c,
);

const withFresh = (fresh: SeatCaseRuns["fresh"]) =>
  flaggedRound.map((c) => (c.id === FLAGGED ? { ...c, fresh } : c));

describe("the rule a round of the first mate's evaluations is read by", () => {
  it("passes the recorded runs: within the bound, and no case three behind", () => {
    const reading = seatEvaluationVerdict(recorded.cases);
    // Settings capture passed 4 of its first 6 commands runs against 6 with tools, two behind, and
    // no other case is further behind.
    expect(reading).toMatchObject({ verdict: "pass", reasons: [], rerun: [] });
    // 39 cases read over 6 runs sum to +45 passes for commands, and the one three-run case that
    // differs to -1: (45 / 6 - 1 / 3) / 61.
    expect(reading.overall?.cases).toBe(61);
    expect(reading.overall?.difference.toFixed(4)).toBe("0.1175");
    expect(reading.overall?.lower.toFixed(4)).toBe("0.0884");
  });

  it("owes fresh runs to a case three behind before the round can be read", () => {
    const reading = seatEvaluationVerdict(flaggedRound);
    expect(reading.verdict).toBe("rerun");
    expect(reading.reasons).toEqual([]);
    expect(reading.rerun).toEqual([FLAGGED]);
    // One pass fewer for commands than the recorded runs: (44 / 6 - 1 / 3) / 61.
    expect(reading.overall?.difference.toFixed(4)).toBe("0.1148");
  });

  it("fails the same runs with the modes exchanged, where commands sit twelve points below tools", () => {
    const reading = seatEvaluationVerdict(exchanged);
    expect(reading.verdict).toBe("fail");
    expect(reading.reasons).toEqual([
      "commands' pass share reads -11.7 points against tools' over 61 cases, and its 95% bound of -14.7 is past the 5 points allowed",
    ]);
    // The ten cases three or more behind; the four that are two behind are not among them.
    expect(reading.rerun).toEqual([
      "answerOwnership/ownership-clean-reproduction",
      "answerOwnership/ownership-fix-options",
      "approvalHandoff/hold",
      "approvalHandoff/save-and-defer",
      "firstmateSignOff/answer-close-now",
      "firstmateSignOff/answer-correction",
      "firstmateSignOff/answer-thanks",
      "firstmateSignOff/required-action-close",
      "heartbeat/new-last-part",
      "stepTitles/step-titles-sixteen-steps",
    ]);
  });

  it("clears a flagged case whose fresh commands runs pass two fewer", () => {
    // Settings capture's first six recorded runs, read here as its fresh runs: tools passed 6 and
    // commands 4.
    const first = recorded.cases.find((c) => c.id === FLAGGED)!;
    const reading = seatEvaluationVerdict(
      withFresh({ tools: first.tools.slice(0, 6), commands: first.commands.slice(0, 6) }),
    );
    expect(reading).toMatchObject({ verdict: "pass", reasons: [], rerun: [] });
  });

  it("counts a flagged case a loss when its fresh commands runs again pass three fewer", () => {
    // Settings capture did not keep its gap in its next six recorded runs, so its fresh runs here
    // repeat the six that flagged it.
    const flagged = flaggedRound.find((c) => c.id === FLAGGED)!;
    const reading = seatEvaluationVerdict(
      withFresh({ tools: flagged.tools, commands: flagged.commands }),
    );
    expect(reading.verdict).toBe("fail");
    expect(reading.reasons).toEqual([
      "approvalHandoff/settings-capture passed 3 of its 6 commands runs against 6 with tools, and 3 of its 6 fresh commands runs against 6",
    ]);
  });

  it("flags a three-run case that commands passed twice fewer", () => {
    // The model-name wake case passed one of its three tools runs and no commands run on record;
    // read here as if tools had passed two.
    const cases = recorded.cases.map((c) =>
      c.id === "everydayModelNames/wake-gemini-neon" ? { ...c, tools: [true, true, false] } : c,
    );
    expect(seatEvaluationVerdict(cases).rerun).toEqual(["everydayModelNames/wake-gemini-neon"]);
  });

  it("reads no round while a case is short of its planned runs", () => {
    // The last recorded round ran each case five times in each mode: its 39 cases in the six-run
    // groups still owe one run, and the 22 in the three-run groups owe none.
    const five = recorded.cases.map((c) => ({
      ...c,
      tools: c.tools.slice(0, 5),
      commands: c.commands.slice(0, 5),
    }));
    const reading = seatEvaluationVerdict(five);
    expect(reading.verdict).toBe("rerun");
    expect(reading.overall).toBeUndefined();
    expect(reading.rerun).toHaveLength(39);
    expect(reading.rerun).not.toContain("everydayModelNames/wake-gemini-neon");
  });

  it("counts a run's malformed calls only once that command's help was read", () => {
    // The run sent a crew log line its command could not parse before reading any help, then read
    // the crew spawn help and sent a spawn line it could not parse: two malformed, one after help.
    expect(malformedAfterHelp(recorded.stalledRun.results)).toBe(1);
  });

  it("fails a commands run that made two malformed calls after help, and passes one that made one", () => {
    const counted = (count: number) =>
      seatEvaluationVerdict(
        recorded.cases.map((c) =>
          c.id === "stallRecovery/bounded-read-only-investigation"
            ? { ...c, malformedAfterHelp: [count, 0, 0] }
            : c,
        ),
      );
    expect(counted(1).verdict).toBe("pass");
    expect(counted(2)).toMatchObject({
      verdict: "fail",
      reasons: [
        "stallRecovery/bounded-read-only-investigation made 2 malformed calls after reading that command's help in commands run 1",
      ],
    });
  });
});
