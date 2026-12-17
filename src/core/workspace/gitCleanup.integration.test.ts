import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { APP_GIT_IDENTITY, git, holdCleanups } from "./git";

// This file chains real git and is not about the utility-QoS clamp (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * Who runs git's automatic cleanup after a fetch the app makes, on real
 * repositories (INF-14073: a fetch starts none inside its time limit, the app
 * runs it itself, and one that fails is not repeated at every fetch). Git's
 * own trace names each program it started and the program that started it.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const FETCH = [
  "fetch",
  "--quiet",
  "--no-tags",
  "origin",
  "+refs/heads/main:refs/remotes/origin/main",
];
let trace = "";

beforeEach(() => {
  trace = join(scratchDir("infinitary-git-trace-"), "trace.json");
  vi.stubEnv("GIT_TRACE2_EVENT", trace);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** Git as a person runs it, outside the app, starting no cleanup and leaving no trace. */
function byHand(dir: string, ...args: string[]): string {
  return execFileSync(
    "git",
    [
      ...["-c", "maintenance.auto=false", "-c", "user.name=Cleanup Test"],
      ...["-c", "user.email=cleanup@test", "-C", dir, ...args],
    ],
    { encoding: "utf8", env: { ...process.env, GIT_TRACE2_EVENT: "0" } },
  ).trim();
}

/**
 * A project whose last fetches each left a pack, so git's cleanup is due at the next one.
 * The strategy is pinned because git 2.54's default one fails on a stale lock only where
 * it has old history to drop, while the one before it fails at every cleanup.
 */
function projectDueForCleanup(): string {
  const root = realpathSync(scratchDir("infinitary-cleanup-"));
  const [origin, project] = [join(root, "origin"), join(root, "project")];
  byHand(root, "init", "--quiet", "--initial-branch=main", origin);
  byHand(origin, "commit", "--quiet", "--allow-empty", "-m", "first");
  byHand(root, "clone", "--quiet", origin, project);
  byHand(project, "config", "fetch.unpackLimit", "1");
  byHand(project, "config", "gc.autoPackLimit", "1");
  byHand(project, "config", "maintenance.strategy", "gc");
  for (const message of ["second", "third", "fourth"]) {
    byHand(origin, "commit", "--quiet", "--allow-empty", "-m", message);
    if (message !== "fourth") byHand(project, ...FETCH);
  }
  return project;
}

const packs = (project: string) =>
  readdirSync(join(project, ".git/objects/pack")).filter((name) => name.endsWith(".pack")).length;

type Cleanup = { project: string; byTheFetch: boolean };

/** Every `git maintenance run` git's trace names, and whether a git the app ran started it. */
function cleanups(): Cleanup[] {
  if (!existsSync(trace)) return [];
  return readFileSync(trace, "utf8")
    .split("\n")
    .filter((line) => line.includes('"event":"start"'))
    .map((line) => JSON.parse(line) as { sid: string; argv: string[] })
    .filter(({ argv }) => argv.includes("maintenance"))
    .map(({ sid, argv }) => ({
      project: argv[argv.indexOf("-C") + 1] ?? "",
      byTheFetch: sid.includes("/"),
    }));
}

const cleaned = (project: string) =>
  vi.waitFor(() => expect(packs(project)).toBe(1), { interval: 50 });

it("cleans up after a fetch, in a program the fetch did not start", async () => {
  const project = projectDueForCleanup();
  await git(project, FETCH, { timeoutMs: 30_000 });
  await cleaned(project);
  expect(cleanups()).toEqual([{ project: join(project, ".git"), byTheFetch: false }]);
});

it("starts none where the repository or the fetch asks for none", async () => {
  const settled = projectDueForCleanup();
  byHand(settled, "config", "maintenance.auto", "false");
  await git(settled, FETCH);
  const handedOver = projectDueForCleanup();
  await git(handedOver, [
    "-c",
    "protocol.version=2",
    ...FETCH.toSpliced(1, 0, "--no-auto-maintenance"),
  ]);
  const later = projectDueForCleanup();
  await git(later, FETCH);
  await cleaned(later);
  expect(cleanups().map(({ project }) => project)).toEqual([join(later, ".git")]);
});

// INF-13489: a launch holds the cleanups while it names saved work again, which
// one would delete, and brings a folder that is behind up to date meanwhile.
it("starts none from any command while the cleanups are held", async () => {
  const project = projectDueForCleanup();
  const commit = [...APP_GIT_IDENTITY, "commit", "--quiet", "--allow-empty", "-m"];
  const release = holdCleanups();
  onTestFinished(release);
  await git(project, FETCH);
  await git(project, ["merge", "--quiet", "--ff-only", "refs/remotes/origin/main"]);
  await git(project, ["switch", "--quiet", "--create", "side"]);
  await git(project, [...commit, "beside"]);
  await git(project, ["switch", "--quiet", "main"]);
  await git(project, [...APP_GIT_IDENTITY, "merge", "--quiet", "--no-ff", "-m", "both", "side"]);
  expect(cleanups()).toEqual([]);
  release();
  await git(project, [...commit, "later"]);
  expect(cleanups()).toHaveLength(1);
  await cleaned(project);
});

it("does not start a cleanup that failed over at the next fetch, whichever working copy fetches", async () => {
  const said = vi.spyOn(console, "warn").mockImplementation(() => {});
  const project = projectDueForCleanup();
  const copy = join(dirname(project), "copy");
  byHand(project, "worktree", "add", "--quiet", "-b", "task", copy);
  // What a stopped cleanup left in a real project: an empty lock beside a ref with a history.
  mkdirSync(join(project, ".git/refs/remotes/pr"), { recursive: true });
  byHand(project, "update-ref", "--create-reflog", "refs/remotes/pr/320", "HEAD");
  writeFileSync(join(project, ".git/refs/remotes/pr/320.lock"), "");
  await git(project, FETCH);
  await vi.waitFor(() => expect(said).toHaveBeenCalled(), { interval: 50 });
  await git(project, FETCH);
  await git(copy, FETCH);
  const later = projectDueForCleanup();
  await git(later, FETCH);
  await cleaned(later);
  expect(cleanups().map(({ project: folder }) => folder)).toEqual([
    join(project, ".git"),
    join(later, ".git"),
  ]);
});

it("removes an empty lock a stopped git left days ago, so the cleanup drops old history again", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const project = projectDueForCleanup();
  const [first, newest] = ["main", "origin/main"].map((name) => byHand(project, "rev-parse", name));
  const ref = "refs/remotes/pr/320";
  // A branch with history older than the 90 days git's cleanup keeps (gc.reflogExpire).
  const daysAgo = (days: number) => Math.floor((Date.now() - days * DAY_MS) / 1000);
  execFileSync(
    "git",
    [
      ...["-c", "user.name=Cleanup Test", "-c", "user.email=cleanup@test", "-C", project],
      ...["update-ref", "--create-reflog", ref, first ?? ""],
    ],
    {
      env: { ...process.env, GIT_TRACE2_EVENT: "0", GIT_COMMITTER_DATE: `@${daysAgo(100)} +0000` },
    },
  );
  byHand(project, "update-ref", ref, newest ?? "");
  const history = () => byHand(project, "log", "--walk-reflogs", "--format=%H", ref).split("\n");
  expect(history()).toEqual([newest, first]);
  // What a stopped git left beside it, as old as the two locks INF-14069 found.
  const lock = join(project, ".git", `${ref}.lock`);
  writeFileSync(lock, "");
  utimesSync(lock, daysAgo(3), daysAgo(3));
  await git(project, FETCH);
  await vi.waitFor(() => expect(existsSync(lock)).toBe(false), { interval: 50 });
  expect(byHand(project, "rev-parse", ref)).toBe(newest);
  // The failed cleanup still packed the fetched objects, so the next one due is the one that drops history.
  byHand(join(dirname(project), "origin"), "commit", "--quiet", "--allow-empty", "-m", "fifth");
  await vi.waitFor(
    async () => {
      await git(project, FETCH);
      expect(history()).toEqual([newest]);
    },
    { interval: 50 },
  );
});
