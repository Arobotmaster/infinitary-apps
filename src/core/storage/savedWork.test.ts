import { expect, it, vi } from "vitest";
import { retireClosedCopy } from "../computers/copyClose";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { seedProject } from "../workspace/seedProject";
import {
  awayCopyRefFor,
  type KeptWork,
  keptRefFor,
  OLDER_KEPT_REF_PREFIX,
} from "../workspace/workspaceService";
import { openInMemoryDatabase } from "./db";
import { savedWorkPage } from "./savedWork";

// INF-13489: each launch reads every commit the record names as saved work, to
// make its ref again where a project lost it. The read must find each save
// whoever wrote it, newest last, without walking the rest of the record.
it("reads every save the record names, a page at a time, from the saves alone", async () => {
  const db = openInMemoryDatabase();
  let now = 1_000;
  const tasks = new TaskService({ db, now: () => (now += 1) });
  const sha = (digit: string) => digit.repeat(40);
  const close = (id: string, kept: KeptWork | null) =>
    retireClosedCopy(tasks, id, async () => ({ outcome: "removed", kept }));
  const saved = (ref: string, digit: string): KeptWork => ({
    ref,
    sha: sha(digit),
    dirty: false,
    unlandedCommits: 1,
  });
  try {
    seedProject(db, { id: "shop", name: "shop", path: "/projects/shop" });
    for (const id of ["twice", "older", "clean"])
      seedTask(tasks, { id, title: `Work ${id}`, status: "idle", repoId: "shop" });
    seedTask(tasks, { id: "alone", title: "No project", status: "idle" });
    seedTask(tasks, { id: "moved", title: "Moved off", status: "idle", repoId: "shop" });
    for (let step = 0; step < 200; step += 1)
      tasks.note("twice", `Ran check ${step}.`, { news: false, data: { step } });
    await close("twice", saved(keptRefFor("twice"), "1"));
    await close("older", saved(`${OLDER_KEPT_REF_PREFIX}older`, "2"));
    await close("clean", null);
    await close("alone", saved(keptRefFor("alone"), "3"));
    await close("twice", saved(keptRefFor("twice"), "4"));
    const left = { from: "laptop", head: sha("5") };
    tasks.placement.setAwayCopies("moved", [
      { ...left, at: 7, kept: { at: 8, ref: awayCopyRefFor("moved", 7), sha: sha("6") } },
      { ...left, at: 9, kept: { at: 10 } },
      { ...left, at: 11 },
    ]);

    const prepare = vi.spyOn(db, "prepare");
    const first = savedWorkPage(db, 0, 3);
    const second = savedWorkPage(db, first.next ?? 0, 3);
    const read = [...new Set(prepare.mock.calls.map(([sql]) => sql))];
    prepare.mockRestore();

    expect(first.next).not.toBeNull();
    expect(first.saves).toEqual([
      { repoId: "shop", ref: "refs/infinitary/kept/twice", sha: sha("1") },
      { repoId: "shop", ref: `${OLDER_KEPT_REF_PREFIX}older`, sha: sha("2") },
      { repoId: null, ref: "refs/infinitary/kept/alone", sha: sha("3") },
    ]);
    expect(second).toEqual({
      saves: [
        { repoId: "shop", ref: "refs/infinitary/kept/twice", sha: sha("4") },
        { repoId: "shop", ref: "refs/infinitary/away-copy/moved/7", sha: sha("6") },
      ],
      next: null,
    });
    const plans = read.map((sql) =>
      (
        db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...(sql.includes("?") ? [0, 3] : [])) as {
          detail: string;
        }[]
      ).map((step) => step.detail),
    );
    expect(plans).toEqual([
      [
        "SEARCH e USING INDEX task_events_saved_work (id>?)",
        "SEARCH t USING INDEX sqlite_autoindex_tasks_1 (id=?)",
      ],
      [
        "SEARCH p USING INDEX task_placement_requests_away_copies (<expr>=?)",
        "SEARCH t USING INDEX sqlite_autoindex_tasks_1 (id=?)",
        // The copies one task's own value lists.
        expect.stringMatching(/^SCAN copy VIRTUAL TABLE/),
      ],
    ]);
  } finally {
    db.close();
  }
});
