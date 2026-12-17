import type { PanelTaskBoard, PanelTaskRow } from "@infinitary/contracts";
import { describe, expect, it } from "vitest";
import { partsBarOf, partsCountOf } from "./rows";

/**
 * A collapsed task's count and bar on a board whose parts have parts
 * (./rows.ts), beside ./rows.test.ts, which holds a task's direct parts.
 */

function task(overrides: Partial<PanelTaskRow> & Pick<PanelTaskRow, "id">): PanelTaskRow {
  return {
    key: "FI3-1",
    projectId: "proj-r1",
    parentId: null,
    kind: "work",
    title: "A part",
    goal: null,
    priority: 2,
    status: "active",
    activity: "idle",
    closedReason: null,
    startPolicy: "when-ready",
    flags: { blocked: false, held: false, needsYou: false, ready: true },
    blockedBy: [],
    children: { total: 0, closed: 0 },
    assignee: null,
    model: null,
    repo: null,
    outcomeSummary: null,
    waitingCardId: null,
    createdAt: 0,
    updatedAt: 1,
    startedAt: null,
    closedAt: null,
    ...overrides,
  };
}

function board(tasks: PanelTaskRow[]): PanelTaskBoard {
  return { seq: 1, at: 1, projects: [], tasks };
}
/**
 * A collapsed task's count and bar read its whole tree (INF-13436's plan,
 * the captain's choice "Count and bar read the whole tree"), on a board
 * shaped like the one that plan found: a plan part closed as answered with
 * its builds filed under it, one running, which the bar drew as a grey slot.
 */
describe("a task whose parts have parts (INF-13436)", () => {
  const open = { status: "open", activity: "idle", startPolicy: "on-request" } as const;
  const root = task({
    id: "axi",
    key: "FI3-20",
    title: "Agent tools to commands",
    ...open,
    children: {
      total: 5,
      closed: 3,
      closedIds: ["rerun", "fix", "plan"],
      tree: { total: 9, closed: 4, closedIds: ["rerun", "fix", "built", "plan"] },
    },
  });
  const plan = task({
    id: "plan",
    key: "FI3-21",
    parentId: "axi",
    status: "done",
    closedReason: "answered",
    children: { total: 3, closed: 1, closedIds: ["built"] },
    createdAt: 3,
    closedAt: 4,
  });
  const alpha = task({ id: "alpha", key: "FI3-22", parentId: "axi", ...open, createdAt: 5 });
  const tools = task({ id: "tools", key: "FI3-23", parentId: "axi", ...open, createdAt: 6 });
  const deep = task({
    id: "deep",
    key: "FI3-24",
    parentId: "alpha",
    status: "active",
    activity: "idle",
    waitingCardId: "card-deep",
    createdAt: 7,
  });
  const running = task({
    id: "templates",
    key: "FI3-25",
    parentId: "plan",
    status: "active",
    activity: "running",
    createdAt: 10,
  });
  const queued = task({
    id: "rerun-gate",
    key: "FI3-26",
    parentId: "plan",
    ...open,
    createdAt: 11,
  });
  const tree = board([root, plan, alpha, tools, deep, running, queued]);

  it("counts every task under it at any depth when the host sends its tree", () => {
    expect(partsCountOf(root)).toEqual({ closed: 4, total: 9 });
    // An older home sends no tree: the count reads its direct parts, as before.
    const { tree: _tree, ...direct } = root.children;
    expect(partsCountOf({ ...root, children: direct })).toEqual({ closed: 3, total: 5 });
  });

  it("gives a working task under a finished part its own ember segment, naming it", () => {
    expect(partsBarOf(tree, root)).toEqual([
      { state: "done", id: "rerun" },
      { state: "done", id: "fix" },
      { state: "done", id: "built" },
      { state: "done", id: "plan" },
      // Its open parts first, each followed by the open work under it...
      { state: "rest", id: "alpha" },
      { state: "waiting", id: "deep" },
      { state: "rest", id: "tools" },
      // ...then the open work under its finished part.
      { state: "working", id: "templates" },
      { state: "rest", id: "rerun-gate" },
    ]);
  });

  it("draws its direct parts alone for an older home that sends no tree", () => {
    const { tree: _tree, ...direct } = root.children;
    const older = { ...root, children: direct };
    const at = board([older, plan, alpha, tools, deep, running, queued]);
    expect(partsBarOf(at, older)).toEqual([
      { state: "done", id: "rerun" },
      { state: "done", id: "fix" },
      { state: "done", id: "plan" },
      { state: "rest", id: "alpha" },
      { state: "rest", id: "tools" },
    ]);
  });
});
