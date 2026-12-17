import { expect, it } from "vitest";
import { jobStarts, loadYamlFile } from "./helpers/releaseWorkflows";

// The ask (INF-13091): an Android journeys job that fails in setup ends quickly. In run 49179783676, job 6's second
// attempt failed setting Gradle up after three minutes, then sat in the step that keeps the journeys' reports, with no
// report to keep, until GitHub ended the job 55 minutes after it started.

type Step = {
  id?: string;
  name?: string;
  uses?: string;
  if?: string;
  "continue-on-error"?: boolean;
  "timeout-minutes"?: number;
};
const { steps } = (
  loadYamlFile(".github/workflows/android.yml") as { jobs: { journeys: { steps: Step[] } } }
).jobs.journeys;
const emulator = steps.findIndex(({ id }) => id === "emulator");
const reports = steps.findIndex(({ name }) => name === "Keep the failed journeys' reports");

/** Whether the reports step starts in a job whose step at `failing` fails, each step's `if:` read as GitHub reads it. */
function keepsReports(failing: number): boolean {
  // A rerun of a tier's job that holds the address part, so every setup step starts.
  const classes = "com.getinfinitary.app.journeys.AddressJourney";
  const ran: Record<string, { outcome: string; outputs: Record<string, string> }> = {};
  const contexts = {
    github: { run_attempt: "2" },
    matrix: { device: "tablet", number: 6, classes },
    steps: ran,
  };
  let failed = false;
  for (const [index, step] of steps.entries()) {
    const starts = jobStarts(step.if ?? "success()", contexts, {
      success: !failed,
      failure: failed,
      always: true,
      cancelled: false,
    });
    if (index === reports) return starts;
    if (index === failing) {
      expect(starts, `${step.name ?? step.uses} starts`).toBe(true);
      failed = true;
    }
    if (step.id)
      ran[step.id] = {
        outcome: index === failing ? "failure" : starts ? "success" : "skipped",
        outputs: starts && index !== failing ? { classes } : {},
      };
  }
  throw new Error("The journeys job keeps no reports.");
}

it("starts no reports step in a journeys job that failed in setup", () => {
  const setup = steps.slice(0, emulator);
  expect(setup.some(({ uses }) => uses?.startsWith("gradle/actions/setup-gradle@"))).toBe(true);
  for (const [index, step] of setup.entries())
    if (!step["continue-on-error"])
      expect(keepsReports(index), `${step.name ?? step.uses} failed`).toBe(false);
});

it("keeps a failed journey's reports, within five minutes", () => {
  expect(keepsReports(emulator)).toBe(true);
  expect(steps[reports]?.["timeout-minutes"]).toBeLessThanOrEqual(5);
});
