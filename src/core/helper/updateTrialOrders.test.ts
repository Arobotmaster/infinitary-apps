import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { checkOrder, everyOrder } from "../../../tests/helpers/trialOrders";
import { watcherScript } from "./updateTrial";

/**
 * The rule (INF-12171's plan for a Windows PC's own copy, "the way back
 * reuses updateTrial's trial, claim and went-back"; docs/helper.md, "A copy
 * that does not start"): exactly one of the new copy's run reaching the home
 * (`endTrial`), the watcher going back, and a removal (`cancelTrialForRemoval`)
 * decides a trial, in every order they come in, and what the one that
 * decides leaves is whole: the way back puts the entry and the record back
 * and takes the new copy away; an end or a removal keeps the new copy and
 * takes away what was set aside.
 *
 * A bounded check on the real code, here with the shell's watcher: every
 * order of every subset of the three actors, the watcher in its two steps,
 * each step run whole (`tests/helpers/trialOrders.ts`).
 */

const shell = {
  script: watcherScript,
  run: (part: string, claim: boolean) => {
    const ran = spawnSync("/bin/sh", ["-c", claim ? `${part}\necho claimed` : part], {
      encoding: "utf8",
    });
    return ran.stdout.includes("claimed");
  },
  command: (file: string) => ["/bin/sh", "-c", `echo ran >> '${file}'`],
  nothing: ["/usr/bin/env", "true"],
};

describe("who decides a trial, with the shell's watcher", () => {
  const all = everyOrder();

  it("runs every order of the three actors", () => {
    expect(all).toHaveLength(23);
  });

  for (const order of all)
    it(`exactly one decides: ${order.join(", ")}`, () => checkOrder(order, shell));
});
