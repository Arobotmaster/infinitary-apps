/**
 * A crewmate's `tasks` read as a step of the freeze recorder
 * (docs/freeze-recorder.md, "Work outside the pass"). INF-14038, the
 * captain's pick: crew task reads held 44.7 s of alpha.202's stalls and
 * 7.9 s in a lab replay of the same reads, and the pass record could not
 * say how long they held the main thread in the field.
 */
import { describe, expect, it } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  intentOf,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { PassSteps, type PassTiming, type StepMark } from "../freeze/passSteps";

fakeCrewTimersEachTest();

describe("a crewmate's tasks read", () => {
  it("runs as the tallied crew-task-read step, so the pass record shows its runs and longest run", async () => {
    const steps = new PassSteps();
    const passes: PassTiming[] = [];
    const marks: StepMark[] = [];
    steps.listen({ mark: (mark) => marks.push(mark), pass: (pass) => passes.push(pass) });
    const crew = fakeCrewmate();
    const { supervisor, tasks, specs } = setup(crew, {
      step: (name, run, options) => steps.run(name, run, options),
    });
    await supervisor.intake.commission({
      title: "Find the retained archive",
      intent: intentOf("find it"),
    });
    await tick();
    const ran = tasks.list().find((row) => row.title === "Find the retained archive");
    if (!ran) throw new Error("The commissioned task is missing");

    steps.passStarted();
    const read = await specs[0]?.onQueryTasks?.({ key: ran.key });
    const listed = await specs[0]?.onQueryTasks?.({});
    steps.passStarted();

    expect(read?.rows[0]?.key).toBe(ran.key);
    expect(listed?.rows.map((row) => row.key)).toContain(ran.key);
    expect(marks).toContainEqual({ running: "crew-task-read", unsettled: [] });
    const tallied = passes.at(-1)?.tallied?.find((entry) => entry.name === "crew-task-read");
    expect(tallied).toMatchObject({ runs: 2, maxSyncMs: expect.any(Number) });
    expect(passes.at(-1)?.steps.map((step) => step.name)).not.toContain("crew-task-read");
  });
});
