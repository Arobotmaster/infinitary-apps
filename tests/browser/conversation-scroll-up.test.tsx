import type { ConversationPageRequest, ConversationRound } from "@shared/conversation";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { freshHome, subscribed } from "./freshHome";
import { stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * The conversation's Everything view leaves the reader where their own
 * scroll put them (issue #1412: scrolled up with the trackpad while the
 * crew worked, it went back to the newest round with no click and no new
 * message; docs/renderer.md, "Long lists": the list stays at its end as
 * rows are measured and arrive, unless the scroller moved up). A trackpad's
 * stroke reaches the view as a stream of small steps, one a frame, and none
 * is undone; a new round then leaves the reader's round where it stood.
 * Back at the newest round, a new round keeps the reader there.
 */

const ROUNDS = 120;
/** The core's page: the newest 30, then the 30 before the oldest shown (docs/composer.md, "The conversation"). */
const PAGE = 30;
/** A trackpad's stroke: steps of 10 px, one a frame, each well under the 80 px the view once pulled back. */
const STEP_PX = 10;
const STEPS = 30;
const STROKE_PX = STEP_PX * STEPS;

/** A reply of one to six sentences, so rounds stand at many heights, as real replies do. */
const replyOf = (n: number) =>
  Array.from(
    { length: 1 + (n % 6) },
    (_, i) => `The tide gauge read ${(1 + ((n + i) % 9) * 0.4).toFixed(1)} m at berth ${n}.`,
  ).join(" ");

const roundOf = (n: number): ConversationRound => ({
  id: `r${n}`,
  at: Date.UTC(2026, 11, 1) + n * 60_000,
  kind: "message",
  you: `What did the gauge read at berth ${n}?`,
  reply: { text: replyOf(n), eligibility: "completed" },
});

const frame = () => new Promise((done) => requestAnimationFrame(() => done(undefined)));
async function frames(count: number) {
  for (let i = 0; i < count; i += 1) await frame();
}
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

test("a reader's small upward scroll steps stay, and a new round follows only at the newest round", async () => {
  /** Every round, newest first, as the core pages them. */
  let rounds = Array.from({ length: ROUNDS }, (_, i) => roundOf(ROUNDS - i));
  const bridge = fakeBridge(subscribed(freshHome()));
  bridge.answer("inf:conversation:thread", async (request?: ConversationPageRequest) => {
    const from = request?.before ? rounds.findIndex((r) => r.id === request.before?.id) + 1 : 0;
    return { rounds: rounds.slice(from, from + PAGE), more: from + PAGE < rounds.length };
  });
  await openSize();
  await openWindow(bridge);
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  useShellStore.getState().openConversation();

  const list = () => document.querySelector<HTMLElement>("[data-conversation-rounds]");
  const roundsRead = () => Number(list()?.getAttribute("data-conversation-rounds") ?? 0);
  const roundAt = (id: string) =>
    list()?.querySelector<HTMLElement>(`[data-conversation-round="${CSS.escape(id)}"]`) ?? null;
  const scroller = () => {
    let at = list()?.parentElement ?? null;
    while (at && !["auto", "scroll"].includes(getComputedStyle(at).overflowY))
      at = at.parentElement;
    if (!at) throw new Error("No scroller holds the conversation");
    return at;
  };
  const fromFoot = () => {
    const el = scroller();
    return el.scrollHeight - el.scrollTop - el.clientHeight;
  };
  /** The first drawn round whose top is in the box, and where it stands in the box. */
  const anchor = () => {
    const box = scroller().getBoundingClientRect();
    const round = [
      ...(list()?.querySelectorAll<HTMLElement>("[data-conversation-round]") ?? []),
    ].find((r) => r.getBoundingClientRect().top >= box.top);
    if (!round) throw new Error("No round in the box");
    return {
      id: round.dataset.conversationRound ?? "",
      top: round.getBoundingClientRect().top - box.top,
    };
  };
  /** A new round at the foot, as the captain's message brings one: the core reads it, the window reads again. */
  let newest = ROUNDS;
  const newRound = async () => {
    newest += 1;
    rounds = [roundOf(newest), ...rounds];
    const read = roundsRead();
    bridge.push("inf:event", {
      type: "user_turn",
      text: `What did the gauge read at berth ${newest}?`,
    });
    await expect.poll(roundsRead).toBe(read + 1);
    await frames(6);
  };

  await expect.poll(() => roundAt(`r${ROUNDS}`) !== null).toBe(true);
  await stageAtRest();
  await frames(6);
  expect(fromFoot(), "the conversation opens at its newest round").toBeLessThanOrEqual(1);

  // The stroke: every step leaves the reader a little further from the newest round.
  for (let step = 0; step < STEPS; step += 1) {
    await userEvent.wheel(scroller(), { delta: { y: -STEP_PX } });
    await frame();
  }
  await frames(6);
  expect(fromFoot(), `${STEPS} steps of ${STEP_PX} px up`).toBeGreaterThan(STROKE_PX - 2);
  expect(fromFoot()).toBeLessThan(STROKE_PX + 2);

  // The place holds past the second in which the report saw it go back.
  const read = anchor();
  await wait(1_500);
  await frames(2);
  expect(anchor(), "the reader's place after a second and a half").toEqual(read);

  // A new round arrives below the reader, who stays where they read.
  await newRound();
  const after = anchor();
  expect(after.id).toBe(read.id);
  expect(Math.abs(after.top - read.top), "the reader's round moved").toBeLessThan(2);
  expect(fromFoot()).toBeGreaterThan(STROKE_PX);

  // Back at the newest round, the next new round keeps the reader at the newest round.
  await userEvent.wheel(scroller(), { delta: { y: fromFoot() + 200 } });
  await frames(6);
  expect(fromFoot(), "scrolled back to the newest round").toBeLessThanOrEqual(1);
  await newRound();
  expect(fromFoot(), "a new round at the newest round").toBeLessThanOrEqual(1);
  const box = scroller().getBoundingClientRect();
  const arrived = roundAt(`r${newest}`)?.getBoundingClientRect();
  expect(arrived && arrived.bottom <= box.bottom + 1, "the new round is in view").toBe(true);
});
