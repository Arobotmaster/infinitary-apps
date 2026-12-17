import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { disposableCustody } from "../../../tests/helpers/disposableCustody";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { RootKeys, sha256 } from "./custody";
import { countedEntries, countedItem, localDay, type SettledState } from "./historyCounts";
import { type HistoryItem, type JournalEntry, lastUseOf, UseJournal } from "./journal";
import type { UseState } from "./requests";

// Intent: INF-13473's finding on a Windows PC - a task asked to use a saved
// secret, Not now was pressed and nothing ran, yet Settings → Secrets said
// the secret was "Used today by" that task. A row names a use only once the
// secret left for its program: it ran, runs now, or may have run.
// Rule: for any history of one secret's uses, each ending in any state, the
// row names the newest use that gave the secret out, and no use when none did.
// Bounded check: every order of up to three uses over all nine states, and
// every mix of ends on an app sign-in's counted line, on the journal's own
// reading of the lines the owner writes.
// Intent: INF-14396 - after a restore from a recovery backup, the row names
// the newest use by date, live or recovered, never an older recovered one
// over a newer live one, whatever order history lists them in.
// Rule: whatever order the history lists them in, the row names the use with
// the newest date among those that gave the secret out; on the same date a
// live use over a recovered copy, and otherwise the later listed.
// Bounded check: every list of up to three uses, each live in any of the nine
// states or recovered in any of the seven a restore keeps, dated 1 to 3 with
// ties, recovered ones read back through a real restore.

/** Whether a use ending this way gave its secret out, typed from the rule. */
const GAVE_OUT: Record<UseState, boolean> = {
  waiting: false,
  executing: true,
  completed: true,
  denied: false,
  cancelled: false,
  expired: false,
  invalidated: false,
  unavailable: false,
  unknown: true,
};
const STATES = Object.keys(GAVE_OUT) as UseState[];
const SETTLED = STATES.filter(
  (state): state is SettledState => state !== "waiting" && state !== "executing",
);
const SECRET = "staging-deploy";

/**
 * The journal lines the owner writes for a use that ends this way. A use
 * stopped after `consumed` but before its program started (a changed secret,
 * a copy whose clipboard refused) ends invalidated or unavailable, and is the
 * path a looser rule would count.
 */
function linesFor(request: string, state: UseState): JournalEntry[] {
  const asked: JournalEntry = {
    kind: "requested",
    request,
    intent: `task:deploy-task:${request}`,
    inputDigest: sha256(request),
    digest: sha256(`checked ${request}`),
    secrets: [SECRET],
    program: "/bin/sh",
    reason: "Deploy the reviewed staging build",
    rule: "ask",
  };
  const started: JournalEntry[] = [
    asked,
    { kind: "approved", request, method: "local" },
    { kind: "consumed", request },
  ];
  switch (state) {
    case "waiting":
      return [asked];
    case "executing":
      return started;
    case "completed":
      return [...started, { kind: "completed", request, exitCode: 0 }];
    case "denied":
    case "cancelled":
    case "expired":
      return [asked, { kind: "ended", request, state }];
    default:
      return [...started, { kind: "ended", request, state }];
  }
}

/** One use ending each way, as the journal reads it back. */
async function usesByState(): Promise<Record<UseState, HistoryItem>> {
  return (await liveAndRecovered()).live;
}

/**
 * One use ending each way, as the journal reads it back, and the settled ones
 * as a restore lists them once a recovery backup carried them to a home that
 * does not hold them, as on another computer: the restore turns a waiting or
 * running use into invalidated or unknown (`recoveryStage.ts`), so a
 * recovered use is never either.
 */
async function liveAndRecovered(): Promise<{
  live: Record<UseState, HistoryItem>;
  recovered: Record<SettledState, HistoryItem>;
}> {
  const root = await RootKeys.open(disposableCustody(), { initialize: true, hasRecords: false });
  if (typeof root === "string") throw new Error(root);
  const journal = await UseJournal.open(scratchDir("secrets-last-use-"), root);
  for (const state of STATES) for (const line of linesFor(state, state)) await journal.append(line);
  const read = new Map(journal.history().map((item) => [item.request, item]));
  const live = Object.fromEntries(
    STATES.map((state) => {
      const item = read.get(state);
      expect(item?.state).toBe(state);
      return [state, item];
    }),
  ) as Record<UseState, HistoryItem>;
  const restoredDir = scratchDir("secrets-last-use-restored-");
  await UseJournal.restore(
    restoredDir,
    root,
    { entries: [], recovered: [] },
    {
      id: randomUUID(),
      home: "home-before-restore",
      at: 0,
      uses: SETTLED.map((state) => live[state]),
    },
  );
  const restored = (await UseJournal.open(restoredDir, root)).history();
  const recovered = Object.fromEntries(
    SETTLED.map((state) => {
      const item = restored.find((one) => one.recoveredFrom && one.state === state);
      expect(item?.request).toMatch(/^recovered:/);
      return [state, item];
    }),
  ) as Record<SettledState, HistoryItem>;
  return { live, recovered };
}

type Listed = { state: UseState; recovered: boolean; date: number };

/** Every list of `length` uses, each live in any state or recovered in a settled one, dated 1 to `length`. */
function lists(length: number): Listed[][] {
  const one: Listed[] = [
    ...STATES.map((state) => ({ state, recovered: false })),
    ...SETTLED.map((state) => ({ state, recovered: true })),
  ].flatMap((use) => Array.from({ length }, (_, at) => ({ ...use, date: at + 1 })));
  let all: Listed[][] = [[]];
  for (let at = 0; at < length; at += 1)
    all = all.flatMap((list) => one.map((use) => [...list, use]));
  return all;
}

/** The place in `list` the rule names, worked out from the rule's own words. */
function namedBy(list: Listed[]): number | undefined {
  const gave = list.flatMap((use, at) => (GAVE_OUT[use.state] ? [{ ...use, at }] : []));
  if (gave.length === 0) return undefined;
  const newest = Math.max(...gave.map((use) => use.date));
  const onNewest = gave.filter((use) => use.date === newest);
  const live = onNewest.filter((use) => !use.recovered);
  return (live.length > 0 ? live : onNewest).at(-1)?.at;
}

/** Every order of `length` states, repeats included. */
function orders(length: number): UseState[][] {
  if (length === 0) return [[]];
  return orders(length - 1).flatMap((order) => STATES.map((state) => [...order, state]));
}

/** Every non-empty set of settled ends. */
function mixes(): SettledState[][] {
  return Array.from({ length: 2 ** SETTLED.length - 1 }, (_, index) =>
    SETTLED.filter((_, bit) => (index + 1) & (1 << bit)),
  );
}

describe("a secret's last use", () => {
  it("names the newest use that gave the secret out, for every order of up to three uses in any state", async () => {
    const uses = await usesByState();
    // Another secret's finished use, newest of all, is never this secret's.
    const other = { ...uses.completed, request: "other", secrets: ["website-production"] };
    let cases = 0;
    for (const length of [1, 2, 3])
      for (const order of orders(length)) {
        const history = order.map((state, at) => ({
          ...uses[state],
          request: `${at}-${state}`,
          requestedAt: 1000 * (at + 1),
        }));
        const newest = order.findLastIndex((state) => GAVE_OUT[state]);
        const expected = newest === -1 ? undefined : `${newest}-${order[newest]}`;
        expect(lastUseOf([...history, other], SECRET)?.request, order.join(", ")).toBe(expected);
        cases += 1;
      }
    expect(cases).toBe(9 + 81 + 729);
  });

  it("counts an app sign-in's counted line as used when any use it counts gave the secret out, for every mix of ends", async () => {
    const uses = await usesByState();
    let cases = 0;
    for (const mix of mixes()) {
      const [line, ...more] = countedEntries(
        [],
        mix.map((state, at) => ({ ...uses[state], request: `counted-${at}`, requestedAt: at })),
        localDay,
      ).map(countedItem);
      expect(more).toEqual([]);
      if (!line) throw new Error("The mix counted no line.");
      const countedGaveOut = mix.some((state) => GAVE_OUT[state]);
      for (const later of [undefined, ...STATES]) {
        const history = later
          ? [line, { ...uses[later], request: `later-${later}`, requestedAt: 10_000 }]
          : [line];
        const expected =
          later && GAVE_OUT[later] ? `later-${later}` : countedGaveOut ? line.request : undefined;
        expect(lastUseOf(history, SECRET)?.request, `${mix.join(", ")} then ${later}`).toBe(
          expected,
        );
        cases += 1;
      }
    }
    expect(cases).toBe(127 * 10);
  });

  it("names the newest use by date whatever order history lists it in, live or recovered, for every list of up to three uses", async () => {
    const { live, recovered } = await liveAndRecovered();
    // Another secret's finished use, newest of all, is never this secret's.
    const other = {
      ...live.completed,
      request: "other",
      secrets: ["website-production"],
      requestedAt: 4000,
    };
    const wrong: string[] = [];
    let cases = 0;
    for (const length of [1, 2, 3])
      for (const list of lists(length)) {
        const history = list.map(({ state, recovered: fromBackup, date }, at) => ({
          ...(fromBackup ? recovered[state as SettledState] : live[state]),
          request: `${at}`,
          requestedAt: 1000 * date,
        }));
        const expected = namedBy(list);
        const named = lastUseOf([...history, other], SECRET)?.request;
        if (named !== (expected === undefined ? undefined : `${expected}`))
          wrong.push(`${JSON.stringify(list)} named ${named}, the rule names ${expected}`);
        cases += 1;
      }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(cases).toBe(16 + 32 ** 2 + 48 ** 3);
  });
});
