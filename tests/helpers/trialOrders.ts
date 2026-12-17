/**
 * Who decides an update's trial, in every order (docs/helper.md, "A copy
 * that does not start"): the new copy's run reaching the home (`endTrial`),
 * a removal (`cancelTrialForRemoval`) and the watcher, in its two steps - its
 * claim, then the rest, split where its script says `WATCHER_CLAIMED` - each
 * step run whole on the real code. The shell's watcher runs on a Mac or
 * Linux computer (`src/core/helper/updateTrialOrders.test.ts`), the Windows
 * one under Windows PowerShell
 * (`src/core/helper/updateTrial.windows.integration.test.ts`).
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vitest";
import {
  beginTrial,
  cancelTrialForRemoval,
  endTrial,
  readWentBack,
  setAside,
  setAsidePath,
  type TrialRestore,
  trialInProgress,
  trialPathOf,
  WATCHER_CLAIMED,
  type watcherScript,
} from "../../src/core/helper/updateTrial";
import { scratchDir } from "./scratchDirs";

export type Step = "end" | "remove" | "claim" | "rest";

/** Every order of `steps`, the watcher's rest always after its claim. */
function orders(steps: readonly Step[]): Step[][] {
  if (steps.length === 0) return [[]];
  const out: Step[][] = [];
  for (const step of steps) {
    if (step === "rest" && steps.includes("claim")) continue;
    const others = steps.filter((other) => other !== step);
    for (const tail of orders(others)) out.push([step, ...tail]);
  }
  return out;
}

/** Every order of every non-empty subset of the three actors: 23. */
export function everyOrder(): Step[][] {
  const all: Step[][] = [];
  for (const end of [false, true])
    for (const remove of [false, true])
      for (const watcher of [false, true]) {
        const steps: Step[] = [
          ...(end ? (["end"] as const) : []),
          ...(remove ? (["remove"] as const) : []),
          ...(watcher ? (["claim", "rest"] as const) : []),
        ];
        if (steps.length > 0) all.push(...orders(steps));
      }
  return all;
}

type Watcher = {
  /** The watcher's script for this trial. */
  script: (at: Parameters<typeof watcherScript>[0], restore: TrialRestore) => string;
  /** Runs one part of it whole: true when the claim part ran past its claim. */
  run: (part: string, claim: boolean) => boolean;
  /** What a Task Scheduler command stands in as: one that appends `ran` to `file`. */
  command: (file: string) => string[];
  /** A command that does nothing, as the pause stands in. */
  nothing: string[];
};

function claimOf(dataDir: string): string {
  const path = trialPathOf(dataDir);
  const { id } = JSON.parse(readFileSync(path, "utf8")) as { id: string };
  return `${path}.${id}`;
}

/** A work folder mid-update as `keepWindows` leaves it: the entry and record set aside, the new copy kept. */
function midUpdate(watcher: Watcher) {
  const dataDir = scratchDir("trial-orders-");
  mkdirSync(join(dataDir, "app"), { recursive: true });
  const entry = join(dataDir, "work.xml");
  const record = join(dataDir, "installed.json");
  writeFileSync(entry, "old entry\n");
  writeFileSync(record, "old record\n");
  const previous = setAsidePath(dataDir);
  const pairs = setAside(previous, [{ path: entry }, { path: record }]);
  const copy = join(dataDir, "copies", "new");
  mkdirSync(copy, { recursive: true });
  writeFileSync(join(copy, "Infinitary.exe"), "new copy\n");
  writeFileSync(entry, "new entry\n");
  writeFileSync(record, "new record\n");
  beginTrial(dataDir, join(copy, "Infinitary.exe"), previous);
  const claim = claimOf(dataDir);
  const ran = join(dataDir, "registered");
  const runStop = join(dataDir, "run-stop.json");
  const script = watcher.script(
    {
      trial: trialPathOf(dataDir),
      claim,
      previous,
      back: join(dataDir, "app", "went-back.json"),
      seconds: 0,
    },
    {
      restore: pairs,
      remove: [copy],
      commands: [watcher.command(ran)],
      stop: { runStop, folder: copy, pause: watcher.nothing },
    },
  );
  const lines = script.split(/\r?\n/);
  const at = lines.indexOf(WATCHER_CLAIMED);
  if (at < 0) throw new Error("The watcher's script holds no claim line.");
  return {
    dataDir,
    claim,
    entry,
    record,
    previous,
    copy,
    ran,
    runStop,
    claimPart: lines.slice(0, at).join("\n"),
    restPart: lines.slice(at).join("\n"),
  };
}

/** Runs one order and checks exactly one actor decided, and that what it left is whole. */
export function checkOrder(order: readonly Step[], watcher: Watcher): void {
  const at = midUpdate(watcher);
  const deciders: string[] = [];
  let claimed = false;
  for (const step of order) {
    const open = existsSync(at.claim);
    if (step === "end") {
      if (endTrial(at.dataDir)) deciders.push("end");
    } else if (step === "remove") {
      // A removal with no trial open cancels nothing: it decided nothing.
      if (cancelTrialForRemoval(at.dataDir) && open) deciders.push("remove");
    } else if (step === "claim") {
      claimed = watcher.run(at.claimPart, true);
    } else if (claimed) {
      watcher.run(at.restPart, false);
      if (readWentBack(at.dataDir)) deciders.push("watcher");
    }
  }
  expect(deciders).toHaveLength(1);
  expect(trialInProgress(at.dataDir)).toBe(false);
  expect(existsSync(at.previous)).toBe(false);
  if (deciders[0] === "watcher") {
    expect(readFileSync(at.entry, "utf8")).toBe("old entry\n");
    expect(readFileSync(at.record, "utf8")).toBe("old record\n");
    expect(existsSync(at.copy)).toBe(false);
    expect(readFileSync(at.ran, "utf8").trim()).toBe("ran");
    expect(existsSync(at.runStop)).toBe(true);
  } else {
    expect(readWentBack(at.dataDir)).toBe(false);
    expect(readFileSync(at.entry, "utf8")).toBe("new entry\n");
    expect(readFileSync(at.record, "utf8")).toBe("new record\n");
    expect(existsSync(join(at.copy, "Infinitary.exe"))).toBe(true);
    expect(existsSync(at.ran)).toBe(false);
  }
}
