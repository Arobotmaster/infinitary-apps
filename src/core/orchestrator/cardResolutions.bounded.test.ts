import { ANSWER_DONE_ACTION_ID, NOTE_DONE_ACTION_ID } from "@shared/cardLeave";
import type { Card, CardAction } from "@shared/cards";
import { SETTLED_BY_REPLY_ACTION_ID } from "@shared/endedCard";
import { describe, expect, it } from "vitest";
import { closesAnswerTask, setup } from "../../../tests/helpers/cardServiceHarness";
import { seedTask } from "../tasks/seedTask";
import { SIGNED_OFF_ACTION_ID } from "./cardSignOff";
import { isCaptainAnswer } from "./reviewHistory";

/**
 * The rule, from INF-1898's goal ("Declared card choices retain their
 * ordinary outcome even when their IDs equal an internal resolution name"):
 * whatever id a card's author gives a choice, picking it ends the card's
 * question or answer task as answered with that choice and counts as the
 * captain's answer when the captain picked it, and the app's own endings -
 * the author's withdrawal and a duplicate flag - take the ask back
 * unanswered, whatever ids the card declares. A put-off choice ("Not
 * until", INF-3846 piece 3) answers nothing yet.
 *
 * A bounded check: every id below, as an ordinary or a put-off choice, on
 * a first mate's question with its task-less decision row and on a
 * crewmate's answer card, under each of four endings, run on the real card
 * service over one database, with the outcome worked out from the rule.
 */

/**
 * An ordinary id, and every spelling the card resolution code compared an
 * action with or records as an ending of the app's own.
 */
const IDS = [
  "yes",
  "closed",
  "dismissed",
  "close",
  "defer",
  "duplicate",
  ANSWER_DONE_ACTION_ID,
  SIGNED_OFF_ACTION_ID,
  SETTLED_BY_REPLY_ACTION_ID,
  NOTE_DONE_ACTION_ID,
] as const;
const ENDINGS = ["captain picks", "app picks", "author withdraws", "duplicate flag"] as const;
type Ending = (typeof ENDINGS)[number];
const OWNERS = ["first mate question", "crewmate answer"] as const;

function* cases() {
  for (const owner of OWNERS)
    for (const id of IDS)
      for (const putOff of [false, true])
        for (const ending of ENDINGS) yield { owner, id, putOff, ending };
}

const picks = (ending: Ending) => ending === "captain picks" || ending === "app picks";

describe("a declared choice keeps its outcome whatever its id", () => {
  it("ends every card as the rule says, over every id, choice kind, owner and ending", () => {
    const { tasks, make } = setup();
    const cards = make(undefined, undefined, { closeAnsweredTask: closesAnswerTask(tasks) });
    const original = cards.addFirstmateCard({
      title: "Which export format should the report use?",
      body: "<p>CSV or JSON.</p>",
      actions: [{ id: "csv", label: "Use CSV" }],
    });
    let n = 0;
    for (const c of cases()) {
      n += 1;
      const label = `Choice ${n}`;
      const chosen: CardAction = {
        id: c.id,
        label,
        ...(c.putOff ? { until: { kind: "word" as const } } : {}),
      };
      const input = {
        title: `Which export format, case ${n}?`,
        body: "<p>CSV or JSON.</p>",
        actions: [chosen, { id: "other", label: "Something else" }],
      };
      const taskId = `t${n}`;
      let cardId: string;
      if (c.owner === "first mate question") {
        cardId = cards.addFirstmateCard(input);
        tasks.capture.fileDecision({ id: taskId, title: input.title, cardId });
      } else {
        seedTask(tasks, {
          id: taskId,
          title: `Answer case ${n}`,
          status: "running",
          shape: { kind: "research", deliverable: "answer" },
        });
        cardId = cards.emitCrewmateCard(taskId, { ...input, answering: true }, "model");
        cards.closeOut({ kind: "crewmate", taskId }, "report");
      }
      const card = cards.shown(cardId) as Card;
      const where = JSON.stringify(c);
      expect(
        card?.actions.map((action) => action.id),
        where,
      ).toContain(c.id);
      if (c.ending === "captain picks") cards.resolve(card, c.id, c.id);
      else if (c.ending === "app picks") cards.resolve(card, c.id, c.id, undefined, "host");
      else if (c.ending === "author withdraws")
        cards.close(
          cardId,
          c.owner === "first mate question" ? { kind: "firstmate" } : { kind: "crewmate", taskId },
        );
      else cards.flagDuplicate({ cardId, duplicateOf: original, note: "same ask" });

      const record = tasks.get(taskId);
      if (picks(c.ending) && c.putOff) {
        expect(record?.status, where).toBe(c.owner === "first mate question" ? "open" : "active");
      } else if (picks(c.ending)) {
        expect(record, where).toMatchObject({ status: "done", closedReason: "answered" });
        if (c.owner === "first mate question")
          expect(tasks.timeline(taskId).at(-1)?.text, where).toBe(`chose "${label}"`);
      } else if (c.owner === "first mate question") {
        expect(record, where).toMatchObject({ status: "dropped", closedReason: "superseded" });
      } else {
        expect(record?.status, where).toBe("active");
      }
      if (c.owner === "crewmate answer") {
        const resolved = tasks.timeline(taskId).filter((event) => event.kind === "card_resolved");
        expect(resolved, where).toHaveLength(1);
        const [event] = resolved;
        expect(event && isCaptainAnswer(event), where).toBe(c.ending === "captain picks");
      }
    }
    // Two owners, ten ids, ordinary or put-off, four endings.
    expect(n).toBe(160);
    cards.dispose();
  });
});
