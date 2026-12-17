import { describe, expect, it } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { RootKeys, sha256 } from "./custody";
import type { Counting } from "./historyCounts";
import {
  type HistoryItem,
  type JournalSnapshot,
  type RecoveredHistory,
  UseJournal,
} from "./journal";

// Intent: INF-14407, seen while fixing INF-14396 - one secret used once,
// backed up, restored on the same computer and used again read "3 uses" in
// Settings → Secrets → Use history, listing the first use twice and the
// backup's copy above the newer use. Use history lists each use once and
// newest first, so its count and order match the uses that ran
// (docs/secrets.md, "History" and "Recovery boundary").
// Rule: whatever restores carried them, Use history lists each use once, by
// the request it was asked under - this home's own copy when its journal
// holds one, else the copy the earliest restore kept - in the order the uses
// were asked.
// Bounded check: two uses asked in either order; this home's journal holding
// neither, the older or newer one, or both; a restore already kept beside the
// journal carrying each use not at all, under its own request, under the name
// a backup made after a restore gives it, or both, and kept once or, as an
// earlier build kept the same backup restored twice, twice; and the restore
// being staged carrying each use not at all, under its own request or under
// the name two restores give it: 1,674 cases on the real restore and history.

const keys = async () => {
  const opened = await RootKeys.open(disposableCustody(), { initialize: true, hasRecords: false });
  if (typeof opened === "string") throw new Error(opened);
  return opened;
};

/** Two requests the crew made and the person refused, each under the request a real use gets (`randomUUID`). */
const USES = {
  deploy: {
    request: "6f1c2a9e-0b7d-4e3a-9c51-2d8e7f4a1b06",
    task: "deploy-task",
    program: "/bin/sh",
    secrets: ["website-deploy"],
    reason: "Deploy the website to staging",
  },
  calendar: {
    request: "c0d9e8f7-1a2b-4c3d-8e5f-6a7b8c9d0e1f",
    task: "planning-task",
    program: "/usr/bin/calendar-reader",
    secrets: ["calendar"],
    reason: "Read my next planning meeting",
  },
} as const;
type Use = keyof typeof USES;
const BOTH: Use[] = ["deploy", "calendar"];

/** The restore kept beside the journal, the same backup kept again, the restore before them, and the one being staged. */
const KEPT = "2b7e1516-28ae-4d2a-a6f7-15880928cf4f";
const KEPT_AGAIN = "7c4e2f18-9b3a-4d65-a1e7-0f8d6c5b4a39";
const FIRST = "9a3f5c1e-7d24-4b68-8e0a-3c5f7d9b1e2a";
const STAGED = "e4d1c9a2-5b6f-4e78-9a0b-1c2d3e4f5a6b";

/**
 * How a restore's backup carries a use: under its own request, as a backup of
 * the home that asked it does; under the name a backup made after a restore
 * gives it (`recovered:<collection>:`, once for each restore that carried
 * it); or both, as a backup of a home an earlier build restored on the
 * computer that asked it does.
 */
type Form = "asked" | "carried" | "both";
type Carried = [Use, "asked" | "carried"][];

/** Every way a restore carries the two uses, given the forms it may carry each in. */
function carriedLists(forms: Form[]): Carried[] {
  const entries = (use: Use, form: Form | undefined): Carried =>
    form === undefined
      ? []
      : form === "both"
        ? [
            [use, "asked"],
            [use, "carried"],
          ]
        : [[use, form]];
  const each = [undefined, ...forms];
  return each.flatMap((deploy) =>
    each.map((calendar) => [...entries("deploy", deploy), ...entries("calendar", calendar)]),
  );
}

/** A use as a backup carries it (`secretHistorySchema`). */
function asItem(use: Use, at: number) {
  const { request, task, program, secrets, reason } = USES[use];
  return {
    request,
    intent: `task:${task}:${request}`,
    program,
    secrets: [...secrets],
    reason,
    requestedAt: at,
    state: "denied" as const,
  };
}

/** A collection as a restore keeps it beside the journal, the backup's uses as it carried them. */
function collection(
  id: string,
  home: string,
  carried: Carried,
  dates: Record<Use, number>,
  carriedAs: string,
): RecoveredHistory | undefined {
  if (carried.length === 0) return undefined;
  return {
    id,
    home,
    at: 10_000,
    uses: carried.map(([use, form]) => {
      const item = asItem(use, dates[use]);
      return form === "asked"
        ? item
        : {
            ...item,
            request: `${carriedAs}${item.request}`,
            recoveredFrom: "home-before-two-restores",
            recoveredAt: 500,
          };
    }),
  };
}

/** The journal lines the owner writes for a request the person refused. */
function linesOf(use: Use, at: number): JournalSnapshot["entries"] {
  const { request, task, program, secrets, reason } = USES[use];
  return [
    {
      at,
      entry: {
        kind: "requested",
        request,
        intent: `task:${task}:${request}`,
        inputDigest: sha256(request),
        digest: sha256(`checked ${request}`),
        secrets: [...secrets],
        program,
        reason,
        rule: "ask",
      },
    },
    { at, entry: { kind: "ended", request, state: "denied" } },
  ];
}

type Copy = "own" | "kept" | "again" | "staged";

/** Which use a listed item is and whose copy it is, read from its words and request. */
function listedAs(item: HistoryItem): [Use | undefined, Copy | string, boolean] {
  const use = BOTH.find((one) => USES[one].reason === item.reason);
  const copy = BOTH.some((one) => USES[one].request === item.request)
    ? "own"
    : item.request.startsWith(`recovered:${KEPT}:`)
      ? "kept"
      : item.request.startsWith(`recovered:${KEPT_AGAIN}:`)
        ? "again"
        : item.request.startsWith(`recovered:${STAGED}:`)
          ? "staged"
          : item.request;
  return [use, copy, item.recoveredFrom !== undefined];
}

describe("recovered use history", () => {
  it("lists each use once, by the request it was asked under, in the order asked, whatever restores carried it", async () => {
    const root = await keys();
    type Case = {
      dates: Record<Use, number>;
      own: Use[];
      kept: Carried;
      twice: boolean;
      staged: Carried;
    };
    const cases: Case[] = [
      { deploy: 1000, calendar: 2000 },
      { deploy: 2000, calendar: 1000 },
    ].flatMap((dates) =>
      ([[], ["deploy"], BOTH] as Use[][]).flatMap((own) =>
        carriedLists(["asked", "carried", "both"]).flatMap((kept) =>
          (kept.length > 0 ? [false, true] : [false]).flatMap((twice) =>
            carriedLists(["asked", "carried"]).map((staged) => ({
              dates,
              own,
              kept,
              twice,
              staged,
            })),
          ),
        ),
      ),
    );
    expect(cases).toHaveLength(2 * 3 * (1 + 15 * 2) * 9);
    const run = async ({ dates, own, kept, twice, staged }: Case): Promise<string | undefined> => {
      const dir = scratchDir("secrets-recovered-history-");
      const earlier = [KEPT, ...(twice ? [KEPT_AGAIN] : [])].flatMap(
        (id) => collection(id, "home-two-restores-ago", kept, dates, `recovered:${FIRST}:`) ?? [],
      );
      await UseJournal.restore(
        dir,
        root,
        {
          entries: [...own]
            .sort((a, b) => dates[a] - dates[b])
            .flatMap((use) => linesOf(use, dates[use])),
          recovered: earlier,
        },
        collection(
          STAGED,
          "home-before-restore",
          staged,
          dates,
          `recovered:${KEPT}:recovered:${FIRST}:`,
        ),
      );
      // Worked out from the rule: each use any of them holds, once, in date order.
      const expected = BOTH.filter(
        (use) =>
          own.includes(use) ||
          kept.some(([one]) => one === use) ||
          staged.some(([one]) => one === use),
      )
        .sort((a, b) => dates[a] - dates[b])
        .map((use): [Use, Copy, boolean] => {
          const copy = own.includes(use)
            ? "own"
            : kept.some(([one]) => one === use)
              ? "kept"
              : "staged";
          return [use, copy, copy !== "own"];
        });
      const listed = (await UseJournal.open(dir, root)).history().map(listedAs);
      return JSON.stringify(listed) === JSON.stringify(expected)
        ? undefined
        : `${JSON.stringify({ dates, own, kept, twice, staged })} listed ${JSON.stringify(listed)}, the rule lists ${JSON.stringify(expected)}`;
    };
    // Each case writes and syncs its own journal. A few run side by side to
    // share the waits; more only queue on the disk, which slows the syncs of
    // other test files running beside this one past their time limits.
    const wrong: string[] = [];
    for (let at = 0; at < cases.length; at += 4)
      for (const failed of await Promise.all(cases.slice(at, at + 4).map(run)))
        if (failed) wrong.push(failed);
    expect(wrong.slice(0, 5)).toEqual([]);
  }, 300_000);

  it("after a restore on the same computer, a fold that counts an app sign-in's use leaves no recovered copy of it", async () => {
    // A recovery backup carries an app sign-in's newest uses whole, and the
    // journal later counts them on a line that names no request
    // (docs/secrets.md, "History"); Use history then lists the use once, inside the count.
    const root = await keys();
    const home = await UseJournal.open(scratchDir("secrets-recovered-home-"), root, () => 1000);
    const request = "3e7a9c1b-5d2f-4a6e-8b0c-9d1e2f3a4b5c";
    await home.append({
      kind: "requested",
      request,
      intent: "sign-in:web-search",
      inputDigest: sha256(request),
      digest: sha256(`checked ${request}`),
      secrets: ["exa-search-key"],
      program: "Web search",
      reason:
        "Infinitary searches the web with Exa for a crewmate, as your Web search list allows.",
      rule: "ask",
    });
    await home.append({ kind: "approved", request, method: "sign-in" });
    await home.append({ kind: "consumed", request });
    await home.append({ kind: "completed", request, exitCode: 0 });
    // What a recovery backup holds (`recoverySealing.ts`): the whole uses alone.
    const backup = home.history().filter((item) => !item.counted);
    expect(backup.map((item) => item.request)).toEqual([request]);

    const dir = scratchDir("secrets-recovered-restored-");
    await UseJournal.restore(dir, root, await home.snapshot(), {
      id: STAGED,
      home: "home-before-restore",
      at: 2000,
      uses: backup,
    });
    // Every settled app sign-in use counts once one waits, so this opening folds it on disk.
    const counting: Counting = { keep: 0, at: 1, day: () => "2026-12-16" };
    const listed = (await UseJournal.open(dir, root, () => 3000, counting)).history();
    expect(listed.map(({ counted, recoveredFrom }) => [counted?.uses, recoveredFrom])).toEqual([
      [1, undefined],
    ]);
  });
});
