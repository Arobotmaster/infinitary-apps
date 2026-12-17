import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { HandOverJournal, HandOverStepLog, undoHandOver } from "./handOverJournal";

/** The next append to the step log writes half its line and fails, as on a full disk. */
const fullDisk = vi.hoisted(() => ({ next: false }));
vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs")>();
  const appendFileSync: typeof real.appendFileSync = (path, data, options) => {
    if (!fullDisk.next) return real.appendFileSync(path, data, options);
    fullDisk.next = false;
    const text = String(data);
    real.appendFileSync(path, text.slice(0, text.length / 2), options);
    throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
  };
  return { ...real, default: { ...real, appendFileSync }, appendFileSync };
});

/**
 * INF-13042 (INF-13035's approved plan, part 1): the hand-over's undo puts
 * back what it moved and writes over nothing, even when something made a
 * moved path again meanwhile, such as a work service started again.
 */
describe("the hand-over's undo", () => {
  it("puts a moved file back where something was made again meanwhile, keeping what was made aside", () => {
    const root = scratchDir("infinitary-hand-over-journal-");
    const from = join(root, "work", "accounts", "registry.json");
    const to = join(root, "userData", "accounts", "registry.json");
    mkdirSync(join(root, "work", "accounts"), { recursive: true });
    writeFileSync(from, '{"accounts":["svc-codex"]}\n');
    const aside = join(root, "made-since");
    const journal = new HandOverJournal([], () => {}, aside);
    journal.rename(from, to);
    const renamed = journal.steps.findIndex((step) => step.kind === "rename");
    // A service started again writes an empty registry where its own was.
    writeFileSync(from, '{"accounts":[]}\n');

    undoHandOver(journal.steps, aside, (line) => {
      throw new Error(line);
    });
    expect(readFileSync(from, "utf8")).toBe('{"accounts":["svc-codex"]}\n');
    expect(existsSync(to)).toBe(false);
    expect(readFileSync(join(aside, `${renamed}-registry.json`), "utf8")).toBe('{"accounts":[]}\n');
  });

  it("numbers what it keeps aside by the step's place in the whole journal, for a piece undone alone", () => {
    const root = scratchDir("infinitary-hand-over-journal-");
    const aside = join(root, "made-since");
    const journal = new HandOverJournal([], () => {}, aside);
    mkdirSync(join(root, "a"), { recursive: true });
    writeFileSync(join(root, "a", "one.txt"), "first\n");
    journal.rename(join(root, "a", "one.txt"), join(root, "b", "one.txt"));
    const mark = journal.mark();
    writeFileSync(join(root, "a", "two.txt"), "second\n");
    journal.rename(join(root, "a", "two.txt"), join(root, "b", "two.txt"));
    writeFileSync(join(root, "a", "two.txt"), "made again\n");

    journal.undoSince(mark, (line) => {
      throw new Error(line);
    });
    expect(readFileSync(join(root, "a", "two.txt"), "utf8")).toBe("second\n");
    expect(readFileSync(join(aside, `${mark}-two.txt`), "utf8")).toBe("made again\n");
    expect(readFileSync(join(root, "b", "one.txt"), "utf8")).toBe("first\n");
    expect(journal.steps).toHaveLength(mark);
  });

  it("keeps in the journal a step it could not take back, for the next undo", () => {
    const root = scratchDir("infinitary-hand-over-journal-");
    const journal = new HandOverJournal([], () => {}, join(root, "made-since"));
    mkdirSync(join(root, "a"), { recursive: true });
    writeFileSync(join(root, "a", "one.txt"), "first\n");
    journal.rename(join(root, "a", "one.txt"), join(root, "b", "one.txt"));
    // A folder that lets nothing out, as Windows refuses a rename while a file is open.
    chmodSync(join(root, "b"), 0o500);
    onTestFinished(() => chmodSync(join(root, "b"), 0o700));
    const lines: string[] = [];

    journal.undoSince(0, (line) => lines.push(line));
    expect(journal.steps).toEqual([
      { kind: "rename", from: join(root, "a", "one.txt"), to: join(root, "b", "one.txt") },
    ]);
    expect(readFileSync(join(root, "b", "one.txt"), "utf8")).toBe("first\n");
    expect(lines).toHaveLength(1);
    chmodSync(join(root, "b"), 0o700);
    expect(undoHandOver(journal.steps, join(root, "made-since"), () => {})).toEqual([]);
    expect(readFileSync(join(root, "a", "one.txt"), "utf8")).toBe("first\n");
  });

  // INF-13332: an undo run again deletes nothing, though it numbers the steps left anew.
  it("keeps aside whatever an earlier undo kept, when the next undo of a step it held names what it keeps the same", () => {
    const root = scratchDir("infinitary-hand-over-journal-");
    const aside = join(root, "made-since");
    const journal = new HandOverJournal([], () => {}, aside);
    for (const host of ["github.com", "gitlab.com"]) {
      mkdirSync(join(root, "work", host), { recursive: true });
      mkdirSync(join(root, "userData", host), { recursive: true });
      writeFileSync(join(root, "work", host, "sign-in.json"), `service ${host}\n`);
      journal.rename(
        join(root, "work", host, "sign-in.json"),
        join(root, "userData", host, "sign-in.json"),
      );
      // A service started again signs in there anew.
      writeFileSync(join(root, "work", host, "sign-in.json"), `made again ${host}\n`);
    }
    // gitlab.com's folder lets nothing out, as Windows refuses a rename while a file is open.
    chmodSync(join(root, "userData", "gitlab.com"), 0o500);
    onTestFinished(() => chmodSync(join(root, "userData", "gitlab.com"), 0o700));
    expect(journal.steps.map((step) => step.kind)).toEqual(["rename", "rename"]);
    const left = undoHandOver(journal.steps, aside, () => {});
    expect(left).toEqual([journal.steps[1]]);
    writeFileSync(join(root, "work", "gitlab.com", "sign-in.json"), "made again twice\n");
    chmodSync(join(root, "userData", "gitlab.com"), 0o700);

    // The step held is the only one left, so it takes the number github.com's step had.
    expect(undoHandOver(left, aside, () => {})).toEqual([]);
    for (const host of ["github.com", "gitlab.com"])
      expect(readFileSync(join(root, "work", host, "sign-in.json"), "utf8")).toBe(
        `service ${host}\n`,
      );
    expect(
      readdirSync(aside)
        .map((name) => readFileSync(join(aside, name), "utf8"))
        .sort(),
    ).toEqual(["made again github.com\n", "made again gitlab.com\n", "made again twice\n"]);
  });
});

describe("a hand-over's step log", () => {
  it("keeps every step left readable when a write of a step failed part way and the same run's undo marked steps after it", () => {
    const root = scratchDir("infinitary-hand-over-step-log-");
    const log = new HandOverStepLog(join(root, "steps.jsonl"));
    const journal = new HandOverJournal([], log, join(root, "made-since"));
    mkdirSync(join(root, "a"), { recursive: true });
    for (const name of ["one", "two", "three"])
      writeFileSync(join(root, "a", `${name}.txt`), `${name}\n`);
    journal.rename(join(root, "a", "one.txt"), join(root, "b", "one.txt"));
    const mark = journal.mark();
    const kept = [...journal.steps];
    journal.rename(join(root, "a", "two.txt"), join(root, "b", "two.txt"));
    fullDisk.next = true;
    expect(() =>
      journal.rename(join(root, "a", "three.txt"), join(root, "b", "three.txt")),
    ).toThrow("ENOSPC");
    // The piece falls back as a working copy's does, marking what it took back after the failed write.
    journal.undoSince(mark, (line) => {
      throw new Error(line);
    });

    expect(new HandOverStepLog(log.path).read()).toEqual(kept);
    expect(readFileSync(join(root, "a", "two.txt"), "utf8")).toBe("two\n");
  });
});
