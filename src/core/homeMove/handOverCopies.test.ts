import {
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { bringTaskFolders } from "./handOverCopies";
import { HandOverJournal } from "./handOverJournal";

/**
 * INF-14422: handing a computer's work over to the first mate walked through
 * a staged skill's link and renamed the linked folder's files into the first
 * mate's task folder, emptying working copies and people's own skill folders.
 * The hand-over moves nothing outside the task folders and their aside folder.
 */

const SKILL_FILES = ["SKILL.md", "assets/fonts/latin.woff2", "vendor/react.js"];
const STAGED_SKILLS = ["sessions", "staged", "s1", "project-skills", "skills"];

function writeFiles(dir: string, files: readonly string[]): void {
  for (const file of files) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), `content of ${file}\n`);
  }
}

/** Every entry under `dir` as lstat sees it, links read and never followed. */
function snapshot(dir: string, under = ""): Record<string, string> {
  const found: Record<string, string> = {};
  for (const name of readdirSync(join(dir, under)).sort()) {
    const path = under ? `${under}/${name}` : name;
    const entry = lstatSync(join(dir, path));
    if (entry.isSymbolicLink()) found[path] = `link ${readlinkSync(join(dir, path))}`;
    else if (entry.isDirectory()) {
      found[path] = "folder";
      Object.assign(found, snapshot(dir, path));
    } else found[path] = `file ${readFileSync(join(dir, path), "utf8")}`;
  }
  return found;
}

/** A service task folder and the first mate's folder for the same task, each holding one staged session. */
function taskFolders(root: string) {
  const work = join(root, "work", "tasks", "t1");
  const home = join(root, "home", "crewmates", "t1");
  for (const task of [work, home]) {
    mkdirSync(join(task, ...STAGED_SKILLS), { recursive: true });
    writeFileSync(join(task, "sessions", "s1.jsonl"), "{}\n");
  }
  return { work, home, aside: join(root, "aside", "crewmates", "t1") };
}

function handOver(root: string, folders: ReturnType<typeof taskFolders>): void {
  const journal = new HandOverJournal([], () => {}, join(root, "made-since"));
  bringTaskFolders(folders.work, folders.home, folders.aside, journal);
}

describe("handing a task's folders over to the first mate", () => {
  it("leaves a working copy whole when the service's staged skill links to it", () => {
    const root = scratchDir("infinitary-hand-over-links-");
    const copy = join(root, "work", "worktrees", "t1");
    const skill = join(copy, ".claude", "skills", "infinitary-design");
    writeFiles(skill, SKILL_FILES);
    const before = snapshot(copy);
    const folders = taskFolders(root);
    symlinkSync(skill, join(folders.work, ...STAGED_SKILLS, "infinitary-design"));
    // The first mate's record copy holds the same session's skill as real files.
    writeFiles(join(folders.home, ...STAGED_SKILLS, "infinitary-design"), SKILL_FILES);

    handOver(root, folders);

    expect(snapshot(copy)).toEqual(before);
    const moved = join(folders.home, ...STAGED_SKILLS, "infinitary-design");
    expect(readlinkSync(moved)).toBe(skill);
    expect(snapshot(join(folders.aside, ...STAGED_SKILLS, "infinitary-design"))).toMatchObject({
      "SKILL.md": "file content of SKILL.md\n",
    });
  });

  it("leaves a person's own skill folder whole when a staged skill links to it", () => {
    const root = scratchDir("infinitary-hand-over-links-");
    const personal = join(root, "person", ".claude", "skills", "notes");
    writeFiles(personal, ["SKILL.md", "examples/one.md"]);
    const before = snapshot(personal);
    const folders = taskFolders(root);
    symlinkSync(personal, join(folders.work, ...STAGED_SKILLS, "notes"));
    writeFiles(join(folders.home, ...STAGED_SKILLS, "notes"), ["SKILL.md", "examples/one.md"]);

    handOver(root, folders);

    expect(snapshot(personal)).toEqual(before);
  });

  it("leaves a junction's folder whole, and writes nothing into a folder the first mate's side links to", () => {
    const root = scratchDir("infinitary-hand-over-links-");
    const linkedFromWork = join(root, "person", "skills", "from-work");
    const linkedFromHome = join(root, "person", "skills", "from-home");
    writeFiles(linkedFromWork, ["SKILL.md"]);
    writeFiles(linkedFromHome, ["SKILL.md"]);
    const before = snapshot(join(root, "person"));
    const folders = taskFolders(root);
    // "junction" makes a directory junction on Windows and a plain link elsewhere.
    symlinkSync(linkedFromWork, join(folders.work, ...STAGED_SKILLS, "a"), "junction");
    writeFiles(join(folders.home, ...STAGED_SKILLS, "a"), ["SKILL.md"]);
    writeFiles(join(folders.work, ...STAGED_SKILLS, "b"), ["SKILL.md", "extra.md"]);
    symlinkSync(linkedFromHome, join(folders.home, ...STAGED_SKILLS, "b"), "junction");

    handOver(root, folders);

    expect(snapshot(join(root, "person"))).toEqual(before);
    expect(snapshot(join(folders.home, ...STAGED_SKILLS, "b"))).toEqual({
      "SKILL.md": "file content of SKILL.md\n",
      "extra.md": "file content of extra.md\n",
    });
  });

  /**
   * Bounded check: every pair of what the service's side and the first
   * mate's side can hold at one path, each a nothing, a file, a folder, a
   * link to an outside folder, a link to an outside file or a dangling link.
   * Folders outside the task folders read the same after as before, and the
   * service's entry lands at the first mate's path as it was.
   */
  const KINDS = ["none", "file", "folder", "folderLink", "fileLink", "danglingLink"] as const;
  type Kind = (typeof KINDS)[number];

  function place(kind: Kind, at: string, outside: string): void {
    mkdirSync(dirname(at), { recursive: true });
    if (kind === "file") writeFileSync(at, `file at ${at}\n`);
    else if (kind === "folder") writeFiles(at, ["inner.md", "deep/inner.md"]);
    else if (kind === "folderLink") symlinkSync(join(outside, "folder"), at);
    else if (kind === "fileLink") symlinkSync(join(outside, "file.md"), at);
    else if (kind === "danglingLink") symlinkSync(join(outside, "missing"), at);
  }

  for (const workKind of KINDS)
    for (const homeKind of KINDS)
      it(`moves nothing outside the task folders: service ${workKind}, first mate ${homeKind}`, () => {
        const root = scratchDir("infinitary-hand-over-bounded-");
        const outsides = [join(root, "outside-work"), join(root, "outside-home")];
        for (const outside of outsides) {
          writeFiles(join(outside, "folder"), ["inner.md", "deep/inner.md"]);
          writeFileSync(join(outside, "file.md"), "outside file\n");
        }
        const before = outsides.map((outside) => snapshot(outside));
        const folders = taskFolders(root);
        const workAt = join(folders.work, ...STAGED_SKILLS, "x");
        const homeAt = join(folders.home, ...STAGED_SKILLS, "x");
        place(workKind, workAt, outsides[0] as string);
        place(homeKind, homeAt, outsides[1] as string);
        const workEntry = snapshot(dirname(workAt));

        handOver(root, folders);

        expect(outsides.map((outside) => snapshot(outside))).toEqual(before);
        if (workKind === "none") return;
        const landed = snapshot(dirname(homeAt));
        for (const [path, entry] of Object.entries(workEntry)) expect(landed[path]).toBe(entry);
      });
});
