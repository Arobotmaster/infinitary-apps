import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { leaveAsBefore, WORK } from "../../../tests/helpers/handedOverCopy";
import { handOver, MOVE, world } from "../../../tests/helpers/workTakeoverWorld";
import { git } from "../workspace/git";
import { repairHandedOver } from "./handOverRepair";

/**
 * INF-14072: a computer whose work an earlier version handed over, leaving
 * behind what a working copy's index and history log name, is repaired from
 * the clone the hand-over set aside.
 */

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const TIMEOUT_MS = 10_000;

describe("the repair of an earlier version's hand-over", () => {
  it(
    "brings what it left behind, so git's cleanup finishes again, trying again at the next start when the clone could not be read",
    async () => {
      const at = await world();
      const replaced = await git(at.copy, ["rev-parse", "HEAD"]);
      await WORK.amend(at.copy, "Hello again");
      await WORK.rebase(at.copy, "Hello");
      await handOver(at);
      await leaveAsBefore(at.copy, at.project);
      const cleanUp = () => git(at.project, ["gc", "--quiet"]);
      await expect(cleanUp()).rejects.toThrow("unable to read");

      const config = join(at.homeData, "moved-away", MOVE, "work/repos/project/.git/config");
      const whole = readFileSync(config, "utf8");
      writeFileSync(config, "not a git config\n");
      const lines: string[] = [];
      await repairHandedOver(at.homeData, (line) => lines.push(line));
      expect(lines.at(-1)).toContain("could not check what the working copy of t1 names");
      await expect(cleanUp()).rejects.toThrow("unable to read");

      writeFileSync(config, whole);
      await repairHandedOver(at.homeData, () => {});
      await cleanUp();
      expect(await git(at.copy, ["show", `${replaced}:page.html`])).toBe("<h1>Hello there</h1>");
    },
    TIMEOUT_MS,
  );
});
