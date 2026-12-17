import { execFileSync } from "node:child_process";
import { existsSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { git } from "./git";

// This file chains real git and is not about the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * A fetch the app makes in a project where a stopped git left an empty lock
 * beside a branch, on real repositories (INF-14130: "an empty lock file a
 * stopped git left beside a branch no longer makes every app fetch that
 * writes or prunes that branch fail"). While the lock stays, git fails the
 * first case's fetch with "reference already exists" and the second's with
 * "cannot lock ref" every time, and the app reads no newer version of that
 * branch.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

afterEach(() => {
  vi.restoreAllMocks();
});

/** Git as a person runs it, outside the app. */
function byHand(dir: string, ...args: string[]): string {
  return execFileSync(
    "git",
    [
      ...["-c", "maintenance.auto=false", "-c", "user.name=Lock Test"],
      ...["-c", "user.email=lock@test", "-C", dir, ...args],
    ],
    { encoding: "utf8" },
  ).trim();
}

/** A project cloned from its host with a `main` and a `gone` branch, and the host's folder. */
function clonedProject(): { host: string; project: string } {
  const root = realpathSync(scratchDir("infinitary-fetch-locks-"));
  const [host, project] = [join(root, "host"), join(root, "project")];
  byHand(root, "init", "--quiet", "--initial-branch=main", host);
  byHand(host, "commit", "--quiet", "--allow-empty", "-m", "first");
  byHand(host, "branch", "gone");
  byHand(root, "clone", "--quiet", host, project);
  return { host, project };
}

/** An empty lock beside `ref`, as a git stopped three days ago left it. */
function leftOverLock(project: string, ref: string): string {
  const lock = join(project, ".git", `${ref}.lock`);
  writeFileSync(lock, "");
  const threeDaysAgo = (Date.now() - 3 * DAY_MS) / 1000;
  utimesSync(lock, threeDaysAgo, threeDaysAgo);
  return lock;
}

it("fetches a branch that moved on its host, past an empty lock a stopped git left beside it", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const { host, project } = clonedProject();
  byHand(host, "commit", "--quiet", "--allow-empty", "-m", "second");
  const lock = leftOverLock(project, "refs/remotes/origin/main");
  // The read of a project's newest version before a task starts (`fetchDefaultBranchOnce`).
  await git(
    project,
    ["fetch", "--quiet", "--no-tags", "origin", "+refs/heads/main:refs/remotes/origin/main"],
    { timeoutMs: 30_000, env: { GIT_TERMINAL_PROMPT: "0" } },
  );
  expect(byHand(project, "rev-parse", "refs/remotes/origin/main")).toBe(
    byHand(host, "rev-parse", "main"),
  );
  expect(existsSync(lock)).toBe(false);
});

it("prunes a branch deleted on its host, past an empty lock a stopped git left beside it", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const { host, project } = clonedProject();
  byHand(host, "branch", "--quiet", "-D", "gone");
  const lock = leftOverLock(project, "refs/remotes/origin/gone");
  await git(project, ["fetch", "--quiet", "--prune", "origin"], { timeoutMs: 30_000 });
  expect(byHand(project, "branch", "--remotes", "--format=%(refname)").split("\n")).toEqual([
    "refs/remotes/origin/HEAD",
    "refs/remotes/origin/main",
  ]);
  expect(existsSync(lock)).toBe(false);
});
