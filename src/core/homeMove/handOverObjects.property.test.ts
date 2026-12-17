import { mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  lacks,
  leaveAsBefore,
  relinkCopy,
  serviceCopy,
  setCloneAside,
  WORK,
} from "../../../tests/helpers/handedOverCopy";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { repairHandedOver } from "./handOverRepair";

/**
 * INF-14072. One rule, bounded by every run of up to `LONGEST` pieces of
 * work in a working copy, each of six and in any order, repeats included
 * (runs of three take over a minute):
 *
 * once a working copy is re-linked to the project folder, the project holds
 * every object the copy's index and history log name; and where an earlier
 * version re-linked it without them, so it does after the first mate's next
 * start.
 *
 * Git's own whole check (`git fsck`) says what is missing, never the code
 * that brings it.
 */

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const TIMEOUT_MS = 55_000;
const LONGEST = 2;
/** Cases under way at once: each waits on git, one process at a time. */
const AT_ONCE = 3;

type Piece = keyof typeof WORK;
const PIECES = Object.keys(WORK) as Piece[];

function runsOf(length: number): Piece[][] {
  if (length === 0) return [[]];
  return runsOf(length - 1).flatMap((run) => PIECES.map((piece) => [...run, piece]));
}

describe("what a re-linked working copy names", () => {
  it(
    `is all in the project folder, after every run of up to ${LONGEST} pieces of work, and after a repair`,
    async () => {
      const cases = Array.from({ length: LONGEST + 1 }, (_, length) => runsOf(length)).flat();
      const wrong: { run: string; after: string; lacking: string[] }[] = [];
      /** The runs whose objects an earlier version left behind, so the repair had something to bring. */
      const leftBehind: string[] = [];

      const check = async (pieces: Piece[], root: string) => {
        const run = pieces.join(", ");
        mkdirSync(root);
        // Deep enough that each piece of a run can drop a commit.
        const { project, copy } = await serviceCopy(root, LONGEST + 1);
        for (const [at, piece] of pieces.entries()) await WORK[piece](copy, `text ${at}`);
        const how = await relinkCopy(root);
        if (how !== "linked") throw new Error(`${run}: ${how}`);
        const carried = await lacks(project);
        if (carried.length) wrong.push({ run, after: "the hand-over", lacking: carried });

        await leaveAsBefore(copy, project);
        if ((await lacks(project)).length) leftBehind.push(run);
        setCloneAside(root);
        await repairHandedOver(root, () => {});
        const repaired = await lacks(project);
        if (repaired.length) wrong.push({ run, after: "the repair", lacking: repaired });
      };

      const scratch = realpathSync(scratchDir("infinitary-hand-over-objects-cases-"));
      let next = 0;
      await Promise.all(
        Array.from({ length: AT_ONCE }, async () => {
          while (next < cases.length) {
            const at = next++;
            await check(cases[at] as Piece[], join(scratch, `case-${at}`));
          }
        }),
      );

      expect(cases).toHaveLength(1 + 6 + 36);
      expect(wrong).toEqual([]);
      expect(leftBehind).toEqual(
        expect.arrayContaining(["commit, amend", "commit, drop", "rebase"]),
      );
    },
    TIMEOUT_MS,
  );
});
