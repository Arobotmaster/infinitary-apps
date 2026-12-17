import type { CrewTranscript, CrewTranscriptHeld } from "@shared/crewTranscript";
import type { FmEvent } from "@shared/events";
import type { ReadName } from "@shared/reads";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COALESCE_MS, type ReadApi, ReadExecutor } from "./executor";

/**
 * Issue #1487: a record opened while the link to the first mate's computer
 * was down kept "could not be read" after the link came back, because a
 * refused read was never asked again until something else changed.
 *
 * Rule: once the link is back and reads answer, a read whose last run failed
 * gives its reader the task as it is now, whether or not the task moved and
 * whether or not the window's cards change meanwhile; and the link's return
 * asks nothing again of a read that did not fail.
 *
 * Checked on the real executor and catalog entries in every order of up to
 * `LONGEST` things that can happen to one read before the link returns.
 */

const LONGEST = 5;
const HAPPENS = [
  /** The task changes, and the home says so. */
  "changes",
  /** The home says the task did something that leaves what this read shows as it was. */
  "stirs",
  /** The oldest read under way answers with the task as it was when asked. */
  "answers",
  /** The oldest read under way is refused, as one is when the link it was asked on drops. */
  "refused",
  /** The window's cards change, so what is held is shown again from this window's own side. */
  "cards",
  /** The link comes back, or the person presses Try again. */
  "returns",
  /** The time a burst is held for passes. */
  "waits",
] as const;
type Happens = (typeof HAPPENS)[number];

const TASK = "chart-harbour";
const transcript = (version: number): CrewTranscript => ({
  taskId: TASK,
  earlier: version,
  lines: [],
  revision: `r${version}`,
});
/**
 * A read shown again when the cards change, one that drops an answer which
 * says nothing new, and one that names what it holds so that the answer can
 * say only that it still stands.
 */
const READS: {
  name: ReadName;
  value: (version: number) => object;
  answer?: (version: number, held: unknown) => object;
  changed: FmEvent;
}[] = [
  {
    name: "tasks.detail",
    value: (version) => ({ id: TASK, version }),
    changed: { type: "turn_end", taskId: TASK },
  },
  {
    name: "tasks.crewmate.live",
    value: (version) => ({ text: `Sounded ${version} miles.`, since: 1_000 }),
    changed: { type: "turn_end", taskId: TASK },
  },
  {
    name: "tasks.crewmate",
    value: transcript,
    answer: (version, held): CrewTranscript | CrewTranscriptHeld => {
      const { revision } = transcript(version);
      return held === revision ? { taskId: TASK, revision, unchanged: true } : transcript(version);
    },
    changed: { type: "turn_end", taskId: TASK },
  },
];

function* everyOrder(length: number): Generator<Happens[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const rest of everyOrder(length - 1)) {
    yield rest;
    if (rest.length === length - 1) for (const one of HAPPENS) yield [...rest, one];
  }
}

/** Lets every settled promise's handlers run: the executor chains three. */
const settle = async () => {
  for (let n = 0; n < 8; n += 1) await Promise.resolve();
};

/** One read of one task in a window, driven by what happens to it. */
function watched({ name, value, answer = value, changed }: (typeof READS)[number]) {
  let version = 1;
  /** The home spoke since the newest read was asked, so another is due whatever the link does. */
  let due = false;
  let asked = 0;
  let newest: "answered" | "refused" | null = null;
  const heard: ({ value: unknown } | "failed")[] = [];
  const waiting: { answer: () => void; refuse: () => void }[] = [];
  const listeners = {
    event: new Set<(event: FmEvent) => void>(),
    cards: new Set<() => void>(),
    retry: new Set<() => void>(),
  };
  const on =
    <T>(set: Set<T>) =>
    (listener: T) => {
      set.add(listener);
      return () => set.delete(listener);
    };
  const api: ReadApi = {
    read: (_name, _args, _grant, held) =>
      new Promise((resolve, reject) => {
        asked += 1;
        due = false;
        const now = answer(version, held);
        waiting.push({
          answer: () => {
            newest = "answered";
            resolve(now);
          },
          refuse: () => {
            newest = "refused";
            reject(new Error("The connection to the other Mac went mid-request."));
          },
        });
      }),
    onEvent: on(listeners.event),
    onPush: () => () => {},
    onPresentation: on(listeners.cards),
    onRetryFailed: on(listeners.retry),
  };
  const stop = new ReadExecutor(api).subscribe(
    name,
    { id: TASK },
    { onValue: (now) => heard.push({ value: now }), onError: () => heard.push("failed") },
  );
  const does: Record<Happens, () => boolean> = {
    changes: () => {
      version += 1;
      due = true;
      for (const listener of listeners.event) listener(changed);
      return true;
    },
    stirs: () => {
      due = true;
      for (const listener of listeners.event) listener(changed);
      return true;
    },
    answers: () => {
      const read = waiting.shift();
      read?.answer();
      return read !== undefined;
    },
    refused: () => {
      const read = waiting.shift();
      read?.refuse();
      return read !== undefined;
    },
    cards: () => {
      for (const listener of listeners.cards) listener();
      return true;
    },
    returns: () => {
      for (const listener of listeners.retry) listener();
      return true;
    },
    waits: () => {
      vi.advanceTimersByTime(COALESCE_MS);
      return true;
    },
  };
  return {
    stop,
    /** False when it cannot happen now, such as an answer with no read under way. */
    step: async (one: Happens) => {
      const happened = does[one]();
      await settle();
      return happened;
    },
    state: () => ({ asked, newest, due, underWay: waiting.length, last: heard.at(-1) }),
    now: () => value(version),
  };
}

describe("a read that failed, when the link comes back", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(READS)(
    `$name is read again, and only then, in every order of up to ${LONGEST} events`,
    async (read) => {
      let failedOrders = 0;
      let answeredOrders = 0;
      for (const order of everyOrder(LONGEST)) {
        for (const meanwhile of [undefined, "cards"] as const) {
          const reader = watched(read);
          let possible = true;
          for (const one of order) {
            possible = await reader.step(one);
            if (!possible) break;
          }
          if (possible) {
            const said = `${order.join(", ")}; then ${meanwhile ?? "nothing"} during the read`;
            const before = reader.state();
            await reader.step("returns");
            // A read still under way went with the link it was asked on.
            const wentWithLink = before.underWay > 0;
            while (reader.state().underWay > 0) await reader.step("refused");
            await reader.step("waits");
            if (wentWithLink || before.newest === "refused") {
              failedOrders += 1;
              if (meanwhile) await reader.step(meanwhile);
              while (reader.state().underWay > 0) {
                await reader.step("answers");
                await reader.step("waits");
              }
              expect(reader.state().last, said).toEqual({ value: reader.now() });
            } else if (!before.due) {
              answeredOrders += 1;
              expect(reader.state().asked, said).toBe(before.asked);
            }
          }
          reader.stop();
        }
      }
      expect(failedOrders).toBeGreaterThan(1_000);
      expect(answeredOrders).toBeGreaterThan(100);
    },
  );
});
