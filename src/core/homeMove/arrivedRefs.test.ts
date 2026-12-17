import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { destination, finished, move, oldHome, sh } from "../../../tests/helpers/homeMoveHarness";
import {
  awayCopyRefFor,
  checkedOutRefFor,
  keptRefFor,
  OLDER_KEPT_REF_PREFIX,
  OLDER_SEEDED_REF,
  SEEDED_REF,
  sourceRefFor,
} from "../workspace/workspaceService";

// The move's git runs at the test run's own priority (docs/test-cohorts.md, "Budgets").
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Real git for both repositories' bundles and clones and SQLite backups crossing
// between two folders: five times the fastest measured run (1.4 s), rounded up
// (docs/test-cohorts.md).
vi.setConfig({ testTimeout: 10_000 });

/** Every ref under the app's two namespaces, with the commit it names. */
function appRefs(repo: string): string[] {
  return sh(
    repo,
    "for-each-ref",
    "--format=%(refname) %(objectname)",
    "refs/infinitary/",
    "refs/fm3000/", // Firstmate 3000's names, still read
  )
    .split("\n")
    .filter(Boolean);
}

/**
 * One ref of each name the home keeps outside branches and tags, each naming
 * a commit no branch holds, as a closed task's saved work does.
 */
function keepRefs(repo: string): string[] {
  const names = [
    keptRefFor("task-1"),
    `${OLDER_KEPT_REF_PREFIX}task-0`,
    checkedOutRefFor("task-1"),
    awayCopyRefFor("task-1", 1_765_600_000_000),
    sourceRefFor("task-2", "task-1", true),
    sourceRefFor("task-2", "task-0", false),
    SEEDED_REF,
    OLDER_SEEDED_REF,
  ];
  return names
    .map((name) => {
      const commit = sh(repo, "commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", `kept as ${name}`);
      sh(repo, "update-ref", name, commit);
      return `${name} ${commit}`;
    })
    .sort();
}

// INF-13480: a closed task's saved work lives only on these refs, so a move
// that leaves them behind leaves a task built on that work unable to start
// (docs/devices.md, "What crosses").
describe("the refs the app keeps in a project, after a move", () => {
  it("keeps each ref under refs/infinitary/ and the older refs/fm3000/ at its commit, in a project and in the repository of tasks with no project", async () => {
    const old = oldHome();
    const own = join(old.userData, "default-workspace");
    mkdirSync(own, { recursive: true });
    sh(own, "init", "-q", "-b", "main");
    sh(own, "config", "user.email", "test@example.com");
    sh(own, "config", "user.name", "Test");
    writeFileSync(join(own, "notes.md"), "notes\n");
    sh(own, "add", ".");
    sh(own, "commit", "-q", "-m", "notes");
    const project = keepRefs(old.project);
    const workspace = keepRefs(own);
    expect(appRefs(old.project)).toEqual(project);
    expect(appRefs(own)).toEqual(workspace);
    const to = destination();
    const { outgoing, progress } = move(old, to, {
      projects: () => [
        { id: "r1", path: old.project },
        { id: "default-workspace", path: own },
      ],
    });

    await outgoing.start("mini");

    expect(await finished(progress)).toMatchObject({ stage: "moved" });
    expect(appRefs(join(to.homeData, "fleet", "website"))).toEqual(project);
    expect(appRefs(join(to.homeData, "default-workspace"))).toEqual(workspace);
  });
});
