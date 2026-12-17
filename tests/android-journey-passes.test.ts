import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  androidJourneysLeft,
  keepAndroidJourneyPass,
  readAndroidJourneyPasses,
} from "../scripts/android-journey-passes.ts";
import { ANDROID_PARTS } from "../scripts/android-test-plan.ts";
import { loadYamlFile, workflowString, workflowValue } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

type Step = {
  id: string;
  if: string;
  env: { ANDROID_JOURNEY_PASSES: string; CLASSES: string };
  with: { path: string; key: string; "restore-keys": string };
};
const { jobs } = loadYamlFile(".github/workflows/android.yml") as {
  jobs: { journeys: { steps: Step[] } };
};
function step(id: string): Step {
  const found = jobs.journeys.steps.find((each) => each.id === id);
  if (!found) throw new Error(`No Android journey step named ${id}`);
  return found;
}
function classFor(part: string): string {
  const row = ANDROID_PARTS.find(({ name }) => name === part);
  if (!row) throw new Error(`No Android journey named ${part}`);
  return row.test;
}
const classes = [classFor("address"), classFor("join-read"), classFor("weak-link")] as const;

it("keeps only confirmed Android class passes for reruns (INF-13308, fix 1)", () => {
  const statuses = ["passed", "failed", "unrun"] as const;
  const directory = scratchDir("android-passes-");
  for (const first of statuses)
    for (const second of statuses)
      for (const third of statuses) {
        const outcomes = [first, second, third];
        const path = join(directory, outcomes.join("-"), "passes.json");
        const passed = readAndroidJourneyPasses(path);
        for (const [index, testClass] of classes.entries()) {
          const outcome = outcomes[index];
          if (outcome === "passed" || outcome === "failed") {
            keepAndroidJourneyPass(path, passed, testClass, outcome === "passed" ? 0 : 1);
          }
        }
        expect(androidJourneysLeft(classes, path), outcomes.join(", ")).toEqual(
          classes.filter((_, index) => outcomes[index] !== "passed"),
        );
      }
});

it("supplies the emulator only classes still needing a pass and boots nothing when done (INF-13308, fix 1)", () => {
  const temp = scratchDir("android-rerun-");
  const selection = step("remaining");
  const emulator = step("emulator");
  const ctx = {
    matrix: { classes: classes.join(","), device: "compact", number: 1 },
    runner: { temp },
  };
  const path = workflowString(selection.env.ANDROID_JOURNEY_PASSES, ctx);
  const select = (expected: readonly string[]) => {
    const selectionInput = String(workflowValue(selection.env.CLASSES, ctx)).split(",");
    const selected = androidJourneysLeft(selectionInput, path).join(",");
    const context = { ...ctx, steps: { remaining: { outputs: { classes: selected } } } };
    expect(workflowValue(emulator.if, context)).toBe(expected.length > 0);
    expect(workflowValue(emulator.env.CLASSES, context)).toBe(expected.join(","));
  };
  select(classes);
  const first = readAndroidJourneyPasses(path);
  keepAndroidJourneyPass(path, first, classes[0], 0);
  keepAndroidJourneyPass(path, first, classes[1], 1);
  select(classes.slice(1));
  const second = readAndroidJourneyPasses(path);
  keepAndroidJourneyPass(path, second, classes[1], 0);
  select(classes.slice(2));
  keepAndroidJourneyPass(path, readAndroidJourneyPasses(path), classes[2], 0);
  select([]);
  writeFileSync(path, '{"passed":[');
  select(classes);
});

it("restores passes only from this run's same checkout, emulator shape, and dealt job (INF-13308, fix 1)", () => {
  const restore = step("earlier-passes");
  const save = step("keep-passes");
  const context = (
    attempt: string,
    run = 54321987654,
    commit = "bbbd8147".padEnd(40, "0"),
    device = "compact",
    number = 1,
  ) => ({
    github: { run_id: run, run_attempt: attempt },
    steps: { source: { outputs: { commit } }, emulator: { outcome: "failure" } },
    matrix: { device, number },
    runner: { temp: "/home/runner/work/_temp" },
  });
  const first = context("1");
  const rerun = context("2");
  expect(workflowValue(restore.if, first)).toBe(false);
  expect(workflowValue(restore.if, rerun)).toBe(true);
  const failed = { success: false, cancelled: false, failure: true, always: true };
  expect(workflowValue(save.if, first, failed)).toBe(true);
  expect(workflowString(save.with.path, first)).toBe(workflowString(restore.with.path, rerun));
  const savedKey = String(workflowValue(save.with.key, first));
  const prefix = String(workflowValue(restore.with["restore-keys"], rerun));
  expect(savedKey).toBe(`${prefix}1`);
  expect(workflowValue(restore.with.key, rerun)).toBe(`${prefix}2`);
  for (const other of [
    context("1", 54321987655),
    context("1", undefined, "8".repeat(40)),
    context("1", undefined, undefined, "tablet"),
    context("1", undefined, undefined, undefined, 11),
  ]) {
    expect(String(workflowValue(save.with.key, other)).startsWith(prefix)).toBe(false);
  }
});
