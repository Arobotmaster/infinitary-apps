/**
 * The rule for which files the app removes after a failed git cleanup
 * (INF-14087: "an empty lock file that a stopped git run left beside a branch
 * in a project's git folder no longer keeps that project's git cleanup
 * failing"): it removes a file from a project's git folder only when that file
 * is an empty lock on a ref or its history at least an hour old, and it
 * removes every such lock. A bounded check run on the real
 * `removeLeftOverLocks` over real folders: every place, kind, size and age
 * below for one file, and an old empty file in every place at once.
 */
import { existsSync, mkdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { LEFT_OVER_AFTER_MS, removeLeftOverLocks } from "./gitLeftOverLocks";

const NOW = Date.parse("2026-12-16T09:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

/** Where a file sits in the git folder, and whether the rule calls a lock there one on a ref or its history. */
const PLACES = [
  { path: "HEAD.lock", onARef: true },
  { path: "refs/heads/main.lock", onARef: true },
  // The two INF-14069 found.
  { path: "refs/remotes/pr/320.lock", onARef: true },
  { path: "refs/remotes/origin/inf/main-rerun-flake-guard-fd6a.lock", onARef: true },
  { path: "logs/HEAD.lock", onARef: true },
  { path: "logs/refs/remotes/pr/320.lock", onARef: true },
  { path: "worktrees/copy/HEAD.lock", onARef: true },
  { path: "worktrees/copy/logs/HEAD.lock", onARef: true },
  { path: "worktrees/copy/refs/bisect/bad.lock", onARef: true },
  { path: "index.lock", onARef: false },
  { path: "packed-refs.lock", onARef: false },
  { path: "config.lock", onARef: false },
  { path: "ORIG_HEAD.lock", onARef: false },
  { path: "objects/info/commit-graph.lock", onARef: false },
  { path: "worktrees/copy/index.lock", onARef: false },
  { path: "modules/inner/refs/heads/main.lock", onARef: false },
  { path: "refs/heads/main", onARef: false },
  { path: "refs/heads/main.locked", onARef: false },
  // `refs/linked` is a link to a folder outside the git folder.
  { path: "refs/linked/main.lock", onARef: false },
] as const;
/** A plain file, a folder, or a link to an empty file outside the git folder. */
const KINDS = ["file", "folder", "link"] as const;
const SIZES = [0, 41] as const;
const AGES_MS = [0, LEFT_OVER_AFTER_MS - 1, LEFT_OVER_AFTER_MS, 3 * DAY_MS] as const;

type Case = {
  place: (typeof PLACES)[number];
  kind: (typeof KINDS)[number];
  size: number;
  ageMs: number;
};

const CASES: Case[] = PLACES.flatMap((place) =>
  KINDS.flatMap((kind) =>
    SIZES.flatMap((size) => AGES_MS.map((ageMs) => ({ place, kind, size, ageMs }))),
  ),
);

/** The rule itself, kept apart from the code under test. */
const leftOver = ({ place, kind, size, ageMs }: Case) =>
  place.onARef && kind === "file" && size === 0 && ageMs >= LEFT_OVER_AFTER_MS;

const at = (ageMs: number) => new Date(NOW - ageMs);

/** A project's git folder and a folder beside it, with the case's file made in the first. */
function plant(root: string, { place, kind, size, ageMs }: Case): void {
  const [gitFolder, outside] = [join(root, ".git"), join(root, "outside")];
  mkdirSync(join(gitFolder, "refs/heads"), { recursive: true });
  mkdirSync(outside, { recursive: true });
  if (!existsSync(join(gitFolder, "refs/linked")))
    symlinkSync(outside, join(gitFolder, "refs/linked"));
  const file = place.path.startsWith("refs/linked/")
    ? join(outside, place.path.slice("refs/linked/".length))
    : join(gitFolder, place.path);
  mkdirSync(dirname(file), { recursive: true });
  if (kind === "folder") mkdirSync(file);
  else if (kind === "link") {
    const target = join(outside, `target-of-${place.path.replaceAll("/", "-")}`);
    writeFileSync(target, "");
    utimesSync(target, at(ageMs), at(ageMs));
    symlinkSync(target, file);
    return;
  } else writeFileSync(file, "a".repeat(size));
  utimesSync(file, at(ageMs), at(ageMs));
}

const stillThere = (root: string, place: string) =>
  existsSync(
    place.startsWith("refs/linked/")
      ? join(root, "outside", place.slice("refs/linked/".length))
      : join(root, ".git", place),
  );

it(`removes exactly the left-over locks, in each of ${CASES.length} cases of one file`, async () => {
  const wrong: string[] = [];
  for (const one of CASES) {
    const root = scratchDir("infinitary-locks-");
    plant(root, one);
    const removed = await removeLeftOverLocks(join(root, ".git"), NOW);
    const expected = leftOver(one) ? [one.place.path] : [];
    const kept = stillThere(root, one.place.path);
    if (JSON.stringify(removed) !== JSON.stringify(expected) || kept === leftOver(one))
      wrong.push(`${JSON.stringify({ ...one, place: one.place.path })}: removed ${removed}`);
  }
  expect(wrong).toEqual([]);
});

it("removes every left-over lock at once, and nothing else, from a folder with an old empty file in each place", async () => {
  const root = scratchDir("infinitary-locks-");
  for (const place of PLACES) plant(root, { place, kind: "file", size: 0, ageMs: 3 * DAY_MS });
  const removed = await removeLeftOverLocks(join(root, ".git"), NOW);
  const expected = PLACES.filter((place) => place.onARef).map((place) => place.path);
  expect(removed.toSorted()).toEqual(expected.toSorted());
  expect(PLACES.filter((place) => stillThere(root, place.path)).map((place) => place.path)).toEqual(
    PLACES.filter((place) => !place.onARef).map((place) => place.path),
  );
});
