import type { ChangeRecord } from "@shared/change";
import type { MergeReview } from "@shared/mergeReview";
import type { WorkShape } from "@shared/routingPolicy";
import {
  type AppDatabase,
  CHANGES_VERSION,
  openDatabase,
  openInMemoryDatabase,
} from "../../src/core/storage/db";
import type {
  MergeAuthorization,
  TaskDelivery,
  TaskStore,
} from "../../src/core/storage/taskRecords";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { scratchDir } from "./scratchDirs";
import { seedDelivery } from "./taskDelivery";

export function setup(db: AppDatabase = openInMemoryDatabase()): {
  db: AppDatabase;
  tasks: TaskService;
} {
  let now = 10_000;
  const tasks = new TaskService({ db, strict: true, now: () => (now += 1_000) });
  return { db, tasks };
}

export function addProject(
  db: AppDatabase,
  id: string,
  forge: "github" | "gitlab" | "git",
  kind: "project" | "personal" = "project",
): void {
  const origin =
    forge === "github"
      ? `https://github.com/octo/${id}.git`
      : forge === "gitlab"
        ? `https://gitlab.com/octo/${id}.git`
        : null;
  db.prepare(
    "INSERT INTO repos (id, path, name, added_at, setup_kind, origin, forge_kind, forge_host, delivery, autonomy, kind) VALUES (?, ?, ?, 1, 'clone', ?, ?, ?, ?, 0, ?)",
  ).run(
    id,
    `/fleet/${id}`,
    id,
    origin,
    forge,
    forge === "git" ? null : `${forge}.com`,
    kind === "personal" ? "local-only" : "direct-pr",
    kind,
  );
}

export const APPROVED = "a".repeat(40);
export const REPAIRED = "b".repeat(40);
export const BASE = "c".repeat(40);
export const PLAIN = "d".repeat(40);

export const KEPT: MergeAuthorization = {
  version: 1,
  id: "approval-1",
  generation: 3,
  issuer: "captain",
  at: 4_000,
  card: { id: "card-done", offerId: "offer-2", actionId: "merge", interactionId: "click-1" },
  target: {
    repoId: "chart",
    host: "github.com",
    owner: "octo",
    name: "chart",
    prNumber: 88,
    branch: "fm/task-kept",
    delivery: "direct-pr",
    method: "squash",
  },
  approvedHead: APPROVED,
  lineage: [
    {
      fromHead: APPROVED,
      toHead: REPAIRED,
      newBase: BASE,
      impact: "none",
      changedPaths: [],
      evidence: "The same change on main's newer guide.",
      validation: "The checks passed at the repaired version.",
      generation: 2,
      at: 5_000,
    },
  ],
  proceedWithOpen: false,
  status: "standing",
};

/** The delivery facts of a kept merge approval at its repaired version, every version fact named. */
/** The owned merge review of the kept profile's pull request, as `check_change` records one. */
export const KEPT_REVIEW: MergeReview = {
  id: "review-1",
  kind: "github",
  host: "github.com",
  owner: "octo",
  name: "chart",
  number: 88,
  headSha: APPROVED,
  base: "main",
  branch: "fm/task-kept",
  method: "squash",
  title: "feat(chart): color the chart",
  at: 3_800,
};

export const KEPT_DELIVERY: Partial<TaskDelivery> = {
  mode: "direct-pr",
  prNumber: 88,
  prUrl: "https://github.com/octo/chart/pull/88",
  changeLabel: "#88",
  headSha: REPAIRED,
  changeLines: { base: BASE, head: REPAIRED, added: 12, deleted: 3, at: 5_200 },
  ci: "green",
  ciAt: 5_300,
  ciStartedAt: 5_100,
  ciFinishedAt: 5_290,
  checks: {
    headSha: REPAIRED,
    items: [{ name: "unit-tests", state: "success" }],
    complete: true,
    absenceDeclared: false,
  },
  reviewVerdict: "pass",
  reviewSha: REPAIRED,
  reviewRisk: "low",
  reviewRiskNote: "One chart.",
  reviewedAt: 5_250,
  reviewChange: "reading-b",
  completionOffers: [
    { cardId: "card-done", offerId: "offer-2", headSha: APPROVED, prNumber: 88, at: 3_900 },
  ],
  mergeAuthorization: KEPT,
  mergeReviews: [KEPT_REVIEW],
  override: {
    words: "Merge it even though the review is late.",
    holds: ["waits"],
    until: "version",
    head: REPAIRED,
    at: 5_400,
  } as unknown as TaskDelivery["override"],
  presentation: {
    revisions: [
      { revision: 1, head: APPROVED, base: "main", title: "feat(chart): color the chart" },
    ],
    receipts: [],
    published: {
      revision: 1,
      head: APPROVED,
      state: "confirmed",
      region: "",
      regionHash: "",
      number: 88,
    },
  } as unknown as TaskDelivery["presentation"],
};

const OPEN_DELIVERY = {
  branch: "fm/task-open-sample",
  repoId: "sample-chart",
  delivery: {
    mode: "direct-pr",
    prNumber: 86,
    prUrl: "https://github.com/example/chart/pull/86",
    changeLabel: "#86",
    ci: "pending",
    ciAt: 4_800,
  } satisfies Partial<TaskDelivery>,
};

/**
 * A profile as the release before this migration saved it: on GitHub, a kept
 * merge approval at its repaired version, a crewmate that has only started,
 * and an older profile's open pull request; on GitLab, a merge request with
 * no version read yet; on a plain Git host, a branch with its checks; and
 * the tasks that carry no change - one not started, an answer, a review
 * the host raised on another task's pull request, work in the personal
 * workspace, and two closed tasks.
 */
export function olderProfile() {
  const dir = scratchDir("change-records-");
  const at = openDatabase(dir, CHANGES_VERSION - 1);
  addProject(at, "chart", "github");
  addProject(at, "wiki", "gitlab");
  addProject(at, "notes", "git");
  addProject(at, "home", "github", "personal");
  const { tasks } = setup(at);
  seedTask(tasks, {
    id: "kept",
    title: "Color the chart",
    status: "idle",
    repoId: "chart",
    branch: "fm/task-kept",
  });
  seedDelivery(tasks, "kept", KEPT_DELIVERY);
  seedTask(tasks, {
    id: "fresh",
    title: "Label the axis",
    status: "running",
    repoId: "chart",
    branch: "fm/task-fresh",
  });
  const open = OPEN_DELIVERY;
  addProject(at, open.repoId, "github");
  seedTask(tasks, {
    id: "real",
    title: "An open pull request from an older profile",
    status: "idle",
    repoId: open.repoId,
    branch: open.branch,
  });
  seedDelivery(tasks, "real", open.delivery);
  seedTask(tasks, {
    id: "opened",
    title: "Explain the legend",
    status: "idle",
    repoId: "wiki",
    branch: "fm/task-opened",
  });
  seedDelivery(tasks, "opened", {
    mode: "direct-pr",
    prNumber: 7,
    prUrl: "https://gitlab.com/octo/wiki/-/merge_requests/7",
    changeLabel: "!7",
    ci: "pending",
  });
  seedTask(tasks, {
    id: "plain",
    title: "Tidy the notes",
    status: "idle",
    repoId: "notes",
    branch: "fm/task-plain",
  });
  seedDelivery(tasks, "plain", { mode: "direct-pr", headSha: PLAIN, ci: "no-pr", ciAt: 6_000 });
  seedTask(tasks, { id: "queued", title: "Not started", status: "queued", repoId: "chart" });
  seedTask(tasks, {
    id: "answer",
    title: "Which chart?",
    status: "idle",
    kind: "question",
    repoId: "chart",
    branch: "fm/task-answer",
  });
  seedTask(tasks, {
    id: "review",
    title: "Review the chart's pull request",
    status: "idle",
    repoId: "chart",
    branch: "fm/task-review",
    parentId: "kept",
    shape: { kind: "review", kind_source: "host:review" } as unknown as WorkShape,
  });
  seedTask(tasks, {
    id: "home",
    title: "Note in the workspace",
    status: "idle",
    repoId: "home",
    branch: "main",
  });
  seedDelivery(tasks, "home", { mode: "in-place" });
  seedTask(tasks, {
    id: "merged",
    title: "Fix the axis",
    status: "idle",
    repoId: "chart",
    branch: "fm/task-merged",
  });
  seedDelivery(tasks, "merged", {
    mode: "direct-pr",
    prNumber: 86,
    headSha: APPROVED,
    landedMode: "pr",
    mergedSha: BASE,
    ci: "merged",
  });
  tasks.close("merged", { status: "done", reason: "merged", actor: "captain" });
  seedTask(tasks, {
    id: "dropped",
    title: "Try a gradient",
    status: "cancelled",
    repoId: "chart",
    branch: "fm/task-dropped",
  });
  at.close();
  return { dir, open };
}

/** What every reader of a task reads of its delivery, in the record's own words. */
export function readDelivery(tasks: TaskService) {
  return Object.fromEntries(tasks.list().map((record) => [record.id, record.delivery]));
}

/** Each task's own change, the one on its own branch, by task id: a pull request it names is a change of its own (INF-2490). */
export function byTask(store: TaskStore): Record<string, ChangeRecord> {
  const ids = new Set(store.changes.list().map((change) => change.taskId ?? ""));
  return Object.fromEntries(
    [...ids].flatMap((id) => {
      const own = store.changes.forTask(id);
      return own ? [[id, own]] : [];
    }),
  );
}

/** The change less what the store assigns - its id and clock - so a match reads the facts. */
export function facts(change: ChangeRecord | undefined) {
  if (!change) return undefined;
  const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...rest } = change;
  return rest;
}
