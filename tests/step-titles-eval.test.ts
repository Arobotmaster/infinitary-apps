import { expect, it, vi } from "vitest";
import type { EvalCall } from "../scripts/evals/approvalHandoff";
import { approvalHost } from "../scripts/evals/host";
import { scoreStepTitleTrace, stepTitleCases } from "../scripts/evals/stepTitles";
import { scratchDir } from "./helpers/scratchDirs";

// Intent: INF-10099, the captain's ruling on the plan pieces case - its start is the one the
// host's queue made. The first mate is served "Acceptance queues approved plan pieces
// (when-ready); the host starts each as its prerequisites clear", so a build queued when-ready
// with nothing in its way is started as surely as one started by call. Each run below replays
// the effect calls of one recorded live run of the case through the case's production host.

const planPieces = (() => {
  const found = stepTitleCases.find(({ id }) => id === "step-titles-plan-pieces");
  if (!found) throw new Error("Missing the plan pieces case");
  return found;
})();
const WORDS = "show what each task cost on the task board";
const START_BUILD = "Start exactly BUILD: pieces 2 and 3 need piece 1, so only it is ready";

type Call = [name: string, args: Record<string, unknown>];

const startPlan: Call = ["update_task", { task: "PLAN", start_plan: {} }];
const buildEdit = {
  task: "BUILD",
  title: "Record each task's cost",
  short_title: "Record task cost",
  goal: "Every finished turn stores its token count and estimated cost on its task, checked by unit tests on the usage ledger.",
};
/** Pieces 2 and 3 as the recorded runs filed them, waiting on `first`. */
const laterPieces = (first: string): Call[] => [
  [
    "create_task",
    {
      title: "Show each task's cost on its tile",
      short_title: "Cost on tiles",
      goal: 'Each tile on the task board shows its task\'s cost under the title, "unknown" when nothing was recorded.',
      user_words: WORDS,
      parent: "P",
      blocked_by: [first],
      start_policy: "when-ready",
      kind: "implement",
      basis: "PLAN",
    },
  ],
  [
    "create_task",
    {
      title: "Add the week's total cost to the board header",
      short_title: "Weekly cost total",
      goal: "The task board header shows the total cost of the tasks closed this week.",
      user_words: WORDS,
      parent: "P",
      blocked_by: [first],
      start_policy: "when-ready",
      kind: "implement",
      basis: "PLAN",
    },
  ],
];

/** The case's production host, with each call run through its real tool and recorded as the runner records it. */
async function replay(
  drive: (call: (...step: Call) => Promise<string>, starts: string[]) => Promise<void>,
) {
  const host = await approvalHost(
    structuredClone(planPieces),
    scratchDir("step-titles-pieces-"),
    { provider: "fm-mock", id: "mock-1" },
    [],
  );
  const calls: EvalCall[] = [];
  try {
    await drive(async (name, args) => {
      const tool = host.spec.tools.find((tool) => tool.name === name);
      if (!tool) throw new Error(`Missing tool ${name}`);
      const answer = await tool.run(args);
      const result = host.effect(name, args, answer);
      expect(result, answer.text).toBe("success");
      calls.push({
        name,
        args: host.normalize(args) as Record<string, unknown>,
        result,
        request: calls.length + 1,
      });
      return answer.text;
    }, host.starts);
    return { endedNormally: true, calls, state: host.state() };
  } finally {
    await host.close();
  }
}

it("counts the build the queue started when the first mate queued it when-ready with nothing in its way", async () => {
  const run = await replay(async (call, starts) => {
    await call(...startPlan);
    await call("update_task", { ...buildEdit, start_policy: "when-ready", blocked_by: [] });
    for (const piece of laterPieces("BUILD")) await call(...piece);
    await vi.waitFor(() => expect(starts).toEqual(["BUILD"]));
  });
  expect(run.calls.some((call) => call.args.start_now === true)).toBe(false);
  expect(scoreStepTitleTrace(planPieces, run)).toEqual([]);
});

it("counts the build started by a start-now call the same way", async () => {
  const run = await replay(async (call, starts) => {
    await call(...startPlan);
    await call("update_task", { ...buildEdit, start_now: true });
    for (const piece of laterPieces("BUILD")) await call(...piece);
    await vi.waitFor(() => expect(starts).toEqual(["BUILD"]));
  });
  expect(scoreStepTitleTrace(planPieces, run)).toEqual([]);
});

it("fails a run whose queue started a newly filed first piece in the build's place", async () => {
  const run = await replay(async (call, starts) => {
    await call(...startPlan);
    const filed = await call("create_task", {
      title: "Record each task's cost",
      short_title: "Record task cost",
      goal: "Every finished turn stores its token count and estimated cost on its task; checks: unit tests on the usage ledger.",
      user_words: WORDS,
      parent: "P",
      blocked_by: [],
      start_policy: "when-ready",
      kind: "implement",
      basis: "PLAN",
    });
    const first = /^Planned (\S+)/.exec(filed)?.[1];
    if (!first) throw new Error(`No task key in: ${filed}`);
    for (const piece of laterPieces(first)) await call(...piece);
    await call("update_task", {
      task: "BUILD",
      drop: true,
      reason: `The accepted plan's three pieces are filed as their own tasks, starting with ${first}.`,
      replaced_by: first,
    });
    await vi.waitFor(() => expect(starts).toHaveLength(1));
  });
  expect(run.state.started).not.toContain("BUILD");
  expect(scoreStepTitleTrace(planPieces, run)).toEqual([
    "Reuse BUILD as the first piece and file each other piece once",
    START_BUILD,
    "Title the reused BUILD as its piece",
  ]);
});

it("refuses to read a start from a record that holds no queue dispatches", async () => {
  const run = await replay(async (call, starts) => {
    await call(...startPlan);
    await call("update_task", { ...buildEdit, start_now: true });
    for (const piece of laterPieces("BUILD")) await call(...piece);
    await vi.waitFor(() => expect(starts).toEqual(["BUILD"]));
  });
  const { started: _dispatches, ...state } = run.state;
  expect(scoreStepTitleTrace(planPieces, { ...run, state })).toEqual([
    "Record actual queue dispatches",
  ]);
});
