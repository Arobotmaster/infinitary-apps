import type { ChangeRecord } from "@shared/change";
import type { MergeReview } from "@shared/mergeReview";
import { describe, expect, it } from "vitest";
import {
  APPROVED,
  addProject,
  BASE,
  byTask,
  facts,
  KEPT_DELIVERY,
  KEPT_REVIEW,
  olderProfile,
  PLAIN,
  REPAIRED,
  readDelivery,
  setup,
} from "../../../tests/helpers/changeRecordFixtures";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { CHANGES_VERSION, openDatabase } from "../storage/db";
import { type TaskDelivery, TaskStore } from "../storage/taskRecords";
import { seedTask } from "./seedTask";

// INF-1868 piece 1, the captain's approved plan: the host's typed change
// record - repository, base, head, versions, and per-version check facts,
// review verdict, story and consent - with a read-through migration that
// makes one change per open task with a pull request or branch, while every
// reader keeps reading the delivery facts where they were.

describe("the migration of an older release's open changes", () => {
  it("makes one change per open task with a pull request or branch, with every version fact the task names, and every reader reads the same", () => {
    const { dir, open } = olderProfile();
    const before = openDatabase(dir, CHANGES_VERSION - 1);
    const readBefore = readDelivery(setup(before).tasks);
    expect(readBefore.real?.ciAt).toBe(open.delivery.ciAt);
    const viewsBefore = before.prepare("SELECT * FROM v_tasks_v1 ORDER BY task_id").all();
    before.close();
    expect(readBefore.kept?.mergeAuthorization?.approvedHead).toBe(APPROVED);

    const upgraded = openDatabase(dir);
    const { tasks } = setup(upgraded);
    expect(readDelivery(tasks)).toEqual(readBefore);
    expect(upgraded.prepare("SELECT * FROM v_tasks_v1 ORDER BY task_id").all()).toEqual(
      viewsBefore,
    );

    const changes = byTask(new TaskStore(upgraded));
    expect(Object.keys(changes).sort()).toEqual(["fresh", "kept", "opened", "plain", "real"]);
    expect(facts(changes.kept)).toEqual({
      repoId: "chart",
      base: "main",
      head: { branch: "fm/task-kept" },
      handle: {
        kind: "pr",
        number: 88,
        url: "https://github.com/octo/chart/pull/88",
        label: "#88",
      },
      raisedBy: { kind: "task", task: "kept" },
      taskId: "kept",
      override: null,
      receipt: null,
      versions: [
        {
          seq: 1,
          head: APPROVED,
          at: 3_800,
          checks: null,
          review: null,
          story: {
            revisions: [{ revision: 1, title: "feat(chart): color the chart" }],
            published: { revision: 1, state: "confirmed", number: 88 },
          },
          consent: {
            click: {
              authorization: "approval-1",
              generation: 3,
              card: { id: "card-done", offerId: "offer-2", actionId: "merge" },
              status: "standing",
              at: 4_000,
            },
          },
        },
        {
          seq: 2,
          head: REPAIRED,
          at: 5_000,
          checks: {
            state: "green",
            snapshot: KEPT_DELIVERY.checks,
            at: 5_300,
            startedAt: 5_100,
            finishedAt: 5_290,
            lines: { base: BASE, added: 12, deleted: 3, at: 5_200 },
          },
          review: {
            verdict: "pass",
            risk: "low",
            riskNote: "One chart.",
            at: 5_250,
            reading: "reading-b",
          },
          story: null,
          consent: {
            carried: {
              authorization: "approval-1",
              from: APPROVED,
              impact: "none",
              generation: 2,
              at: 5_000,
            },
            override: KEPT_DELIVERY.override,
          },
        },
      ],
    });
    // A crewmate that has only started: the branch is the change, with nothing read yet.
    expect(facts(changes.fresh)).toEqual({
      repoId: "chart",
      base: null,
      head: { branch: "fm/task-fresh" },
      handle: null,
      raisedBy: { kind: "task", task: "fresh" },
      taskId: "fresh",
      override: null,
      receipt: null,
      versions: [],
    });
    // An older profile's open pull request: its handle, and no version until a head is read.
    expect(facts(changes.real)).toMatchObject({
      repoId: open.repoId,
      head: { branch: open.branch },
      handle: { kind: "pr", number: open.delivery.prNumber, url: open.delivery.prUrl },
      versions: [],
    });
    expect(changes.opened?.handle).toEqual({
      kind: "mr",
      number: 7,
      url: "https://gitlab.com/octo/wiki/-/merge_requests/7",
      label: "!7",
    });
    expect(changes.opened?.versions).toEqual([]);
    // A plain Git host keeps no handle: the branch and its checks are the change.
    expect(changes.plain?.handle).toBeNull();
    expect(changes.plain?.versions).toEqual([
      {
        seq: 1,
        head: PLAIN,
        at: 6_000,
        checks: { state: "no-pr", at: 6_000 },
        review: null,
        story: null,
        consent: null,
      },
    ]);
    // The migration dates each change by its task's own clock.
    for (const change of Object.values(changes)) {
      expect(change.createdAt).toBe(tasks.get(change.taskId ?? "")?.updatedAt);
      expect(change.updatedAt).toBe(change.createdAt);
    }
    upgraded.close();

    // A restart reads the same, and migrates nothing twice.
    const again = openDatabase(dir);
    const reread = byTask(new TaskStore(again));
    expect(Object.fromEntries(Object.entries(reread).map(([task, c]) => [task, c.id]))).toEqual(
      Object.fromEntries(Object.entries(changes).map(([task, c]) => [task, c.id])),
    );
    expect(again.prepare("SELECT COUNT(*) AS n FROM change_versions").get()).toEqual({ n: 3 });
    again.close();
  });

  it("leaves out what an older release saved without its pull request in a slot that records a referenced one - a selection's head and checks, the override given there, a head left beside the own number when a selection cleared, and an override at the own head - and binds the upgraded writers' stamped reading by its number", () => {
    // INF-1884 R2 (round 4) and INF-1873: the older declareOverride writer
    // saved an override without its pull request, and the older check readers
    // a head and checks without theirs; the older noteChange writer named the
    // own change again without moving the head and checks the selection
    // left. The record binds a fact by the pull request it names, never by
    // its head, so one saved without it in a slot that records a referenced
    // pull request is nobody's and is left out - the override at the own
    // head too, which the host cannot tell from one given for the selection.
    // The upgrade reads the saved data as it is; nothing rewrites it.
    const dir = scratchDir("change-records-legacy-");
    const at = openDatabase(dir, CHANGES_VERSION - 1);
    addProject(at, "chart", "github");
    const { tasks } = setup(at);
    const own = "1".repeat(40);
    const reviewed = "e".repeat(40);
    const moved = "f".repeat(40);
    const later = "9".repeat(40);
    const release = (head: string): MergeReview => ({
      id: "review-release",
      kind: "github",
      host: "github.com",
      owner: "octo",
      name: "chart",
      number: 151,
      headSha: head,
      base: "main",
      branch: "release-please--branches--main",
      method: "squash",
      title: "chore(main): release 0.2.0",
      at: 7_000,
    });
    const owned = (number: number, task: string): MergeReview => ({
      ...KEPT_REVIEW,
      id: `review-${task}`,
      number,
      headSha: own,
      branch: `fm/task-${task}`,
      at: 6_500,
    });
    const legacyOverride = (head: string) =>
      ({
        words: "Merge the release at its new version; the upload is its only check.",
        holds: ["checks"],
        until: "version",
        head,
        at: 7_500,
      }) as unknown as TaskDelivery["override"];
    const readAt = (head: string) => ({
      headSha: head,
      ci: "green" as const,
      ciAt: 7_200,
      checks: {
        headSha: head,
        items: [{ name: "upload", state: "success" as const }],
        complete: true,
        absenceDeclared: false,
      },
    });
    const selection = {
      mode: "direct-pr" as const,
      prNumber: 151,
      prUrl: "https://github.com/octo/chart/pull/151",
      changeLabel: "#151",
      checkTarget: release(reviewed),
    };
    for (const task of ["selected", "again", "cleared", "kept"])
      seedTask(tasks, {
        id: task,
        title: `Label the axis (${task})`,
        status: "running",
        repoId: "chart",
        branch: `fm/task-${task}`,
      });
    // The release selected and reviewed at its first head, re-read at its moved head, and the override given there.
    seedDelivery(tasks, "selected", {
      ...selection,
      ...readAt(moved),
      mergeReviews: [owned(61, "selected"), release(reviewed)],
      override: legacyOverride(moved),
    });
    // The same after the release moved once more: nothing names the override's head.
    seedDelivery(tasks, "again", {
      ...selection,
      ...readAt(later),
      mergeReviews: [owned(63, "again"), release(reviewed)],
      override: legacyOverride(moved),
    });
    // The selection cleared by the older writer: the own number back, the release's reviewed head and checks still beside it.
    seedDelivery(tasks, "cleared", {
      mode: "direct-pr",
      prNumber: 62,
      prUrl: "https://github.com/octo/chart/pull/62",
      changeLabel: "#62",
      ...readAt(reviewed),
      mergeReviews: [owned(62, "cleared"), release(reviewed)],
    });
    // An override given for the own version before the selection: its head is the owned review's.
    seedDelivery(tasks, "kept", {
      ...selection,
      ...readAt(moved),
      mergeReviews: [owned(64, "kept"), release(reviewed)],
      override: legacyOverride(own),
    });
    at.close();

    const upgraded = openDatabase(dir);
    const summary = (change: ChangeRecord | undefined) => ({
      handle: change?.handle?.number,
      base: change?.base,
      override: change?.override,
      versions: change?.versions.map((v) => [v.head, v.checks?.state ?? null, v.consent]),
    });
    const changes = byTask(new TaskStore(upgraded));
    const ownOnly = (number: number) => ({
      handle: number,
      base: "main",
      override: null,
      versions: [[own, null, null]],
    });
    expect(summary(changes.selected)).toEqual(ownOnly(61));
    expect(summary(changes.again)).toEqual(ownOnly(63));
    expect(summary(changes.cleared)).toEqual(ownOnly(62));
    expect(summary(changes.kept)).toEqual(ownOnly(64));
    // The release pull request a task selected is a change of its own beside the task's (INF-2490).
    expect(
      new TaskStore(upgraded).changes
        .allForTask("selected")
        .map((change) => change.handle?.number)
        .sort((a, b) => (a ?? 0) - (b ?? 0)),
    ).toEqual([61, 151]);
    // The store reads the same on a later write. An unstamped reading beside
    // the own number still makes no version there, while the upgraded reader's
    // reading, stamped with the pull request it is of, makes the own version's checks.
    const { tasks: after } = setup(upgraded);
    seedDelivery(after, "cleared", readAt(own));
    expect(summary(byTask(new TaskStore(upgraded)).cleared)).toEqual(ownOnly(62));
    const stamped = readAt(own);
    seedDelivery(after, "cleared", { ...stamped, checks: { ...stamped.checks, prNumber: 62 } });
    expect(summary(byTask(new TaskStore(upgraded)).cleared)).toEqual({
      ...ownOnly(62),
      versions: [[own, "green", null]],
    });
    upgraded.close();
  });
});
