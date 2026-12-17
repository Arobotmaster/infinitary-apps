import { join } from "node:path";
import type { Card } from "@shared/cards";
import { describe, expect, it, vi } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { CardStore } from "../storage/cardStore";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../storage/inboxStore";
import { seedTask } from "../tasks/seedTask";
import { taskFeedLine } from "../tasks/taskFeed";
import { TaskService } from "../tasks/taskService";
import { RepoRegistry } from "../workspace/repoRegistry";
import { WorkspaceService } from "../workspace/workspaceService";
import { AnswerDeliveryCheck } from "./answerDeliveryCheck";
import { askEndingOf } from "./askEnding";
import { CardService } from "./cardService";
import { createSettleOwners } from "./settleOwners";

/** The answer the crewmate puts on the stack: INF-2235's answering+asking plan. */
type AnswerCard = Pick<Card, "id" | "title" | "body" | "actions"> & { asking?: true };

const PLAN_ANSWER: AnswerCard = {
  id: "reading-style-plan",
  title: "A reading-style plan with a separate rights assessment",
  body: '<p>The plan separates reading style from rights assessment.</p><input type="hidden" name="settings" value="separate-rights">',
  asking: true,
  actions: [
    { id: "start", label: "Start the next step", default: true },
    { id: "defer", label: "Save and defer" },
    { id: "abandon", label: "Abandon" },
  ],
};

/**
 * INF-2242's approved plan, replaying INF-2235's answering+asking choice.
 * The real resolution, acceptance, closure, handoff and sweep owners share
 * one database. No model runtime, worktree, signing or external service is
 * needed to observe this bookkeeping boundary.
 */
function fixture(answer: AnswerCard = PLAN_ANSWER) {
  const db = freshDatabase();
  let clock = 1_000;
  const now = () => clock;
  const tasks = new TaskService({ db, strict: true, now });
  const inbox = new InboxStore(db);
  const cardStore = new CardStore(db);
  const root = scratchDir("infinitary-chosen-answer-");
  const workspace = new WorkspaceService(
    {
      worktreesDir: join(root, "worktrees"),
      worktreeTrashDir: join(root, "trash"),
      worktreePoolDir: join(root, "pool"),
      defaultWorkspaceDir: join(root, "default"),
    },
    { pool: false },
  );
  const repos = new RepoRegistry(db, join(root, "fleet"));
  const makeCards = (): CardService =>
    new CardService({
      now,
      tasks,
      cardStore,
      syncCaptainGate: () => {},
      closeAnsweredTask: (card, resolved, by) =>
        settle.declared.closeAnsweredTask(card, resolved, by),
      captainResponded: (card, response, action) => ending.captainResponded(card, response, action),
      settleFacts: () => undefined,
      followupNotice: () => undefined,
      broadcastCrewCounts: () => {},
      broadcastEvent: () => {},
      broadcastCards: () => {},
    });
  const cards = makeCards();
  const ending = askEndingOf(tasks, cards);
  const settle = createSettleOwners({
    now,
    tasks,
    inbox,
    workspace,
    repos,
    cards,
    askEnding: ending,
    runtimeState: () => undefined,
    stopRuntime: () => undefined,
    endLiveTask: () => {},
    isPersonalTask: () => false,
    deliverableOf: (record) => record.shape?.deliverable ?? "change",
    taskDelivery: () => undefined,
    taskAutonomy: () => false,
    resolveTaskRef: (id) => {
      const record = tasks.get(id);
      if (!record) throw new Error(`Unknown task ${id}`);
      return record;
    },
    notifyOp: () => {},
    pokeInbox: () => {},
    sweepGates: async () => {},
    broadcastCrewCounts: () => {},
    broadcastEvent: () => {},
  });
  seedTask(tasks, {
    id: "reading",
    title: "Plan a reading-style feature",
    status: "running",
    shape: { kind: "plan", deliverable: "answer" },
  });
  clock += 1_000;
  tasks.capture.openAsk({ id: "reading-style", text: "How could a reading-style feature work?" });
  tasks.capture.attachAsk("reading-style", "reading", "tool:spawn_crewmate");
  tasks.capture.closeAsk("reading-style", "closed");
  tasks.capture.setAskDelivery("reading-style", "covered");
  clock += 1_000;
  const id = cards.emitCrewmateCard("reading", { ...answer, answering: true }, "model");
  cards.closeOut({ kind: "crewmate", taskId: "reading" }, "report");
  return { db, tasks, inbox, cardStore, cards, ending, settle, makeCards, id };
}

describe("choosing a delivered answer", () => {
  it.each(["start", "defer", "abandon"])(
    "accepts the chosen answer before closing its plan and preserves the %s handoff",
    async (action) => {
      const { db, tasks, inbox, cardStore, cards, settle, makeCards, id } = fixture();
      const card = cards.shown(id) as Card;
      const acceptanceAtClose: unknown[] = [];
      const close = tasks.close.bind(tasks);
      vi.spyOn(tasks, "close").mockImplementation((...args) => {
        if (args[0] === "reading")
          acceptanceAtClose.push(tasks.capture.getAsk("reading-style")?.answerCardId);
        return close(...args);
      });
      let closing: Promise<void> | undefined;
      const closeTask = settle.closing.closeTask.bind(settle.closing);
      vi.spyOn(settle.closing, "closeTask").mockImplementation((...args) => {
        closing = closeTask(...args);
        return closing;
      });
      const answers = [{ name: "settings", values: ["separate-rights"], changed: false }];
      expect(cards.resolve(card, action, action, answers)).toBe(true);
      await closing;
      expect(acceptanceAtClose).toEqual([card.id]);
      expect(tasks.get("reading")).toMatchObject({ status: "done", closedReason: "answered" });
      expect(tasks.capture.getAsk("reading-style")).toMatchObject({
        answerCardId: card.id,
        acceptedAt: expect.any(Number),
      });
      expect(cardStore.chosenAction(card.id)).toBe(action);
      expect(cardStore.past(card.id)).toMatchObject({
        title: card.title,
        body: card.body,
        answers,
      });
      expect(cardStore.past(card.id)?.actions.map((entry) => entry.id)).toEqual(
        card.actions.map((entry) => entry.id),
      );
      const handoffs = () => inbox.pending(FIRSTMATE_RECIPIENT).map((row) => row.facts);
      expect(handoffs()).toEqual([
        expect.objectContaining({
          kind: "answer-closed",
          handoff: expect.objectContaining({
            event: "answer_task_closed",
            choice: expect.objectContaining({ id: action }),
          }),
        }),
      ]);
      // Restart the readers before the legitimate handoff is processed.
      const restartedTasks = new TaskService({ db, strict: true });
      const restored = makeCards();
      const ending = askEndingOf(restartedTasks, restored);
      const check = new AnswerDeliveryCheck({
        tasks: restartedTasks,
        inbox,
        now: Date.now,
        ending,
        raiseNotice: () => {
          throw new Error("An accepted plan needs no duplicate notice");
        },
        cardTitle: () => undefined,
      });
      check.sweep();
      expect(handoffs().some((facts) => facts?.kind === "answer-missing")).toBe(false);
      expect(restartedTasks.capture.getAsk("reading-style")?.answeredAt).toBeNull();
      // Re-delivery finds neither an open offer nor an answer task to close.
      const acceptedAt = restartedTasks.capture.getAsk("reading-style")?.acceptedAt;
      const handoff = handoffs();
      expect(restored.get(card.id)).toBeUndefined();
      expect(settle.declared.closeAnsweredTask(card, { how: "chose", action }, "captain")).toBe(
        false,
      );
      expect(restartedTasks.capture.getAsk("reading-style")?.acceptedAt).toBe(acceptedAt);
      expect(handoffs()).toHaveLength(1);
      inbox.ack(inbox.pending(FIRSTMATE_RECIPIENT).map((row) => row.id));
      check.sweep();
      expect(restartedTasks.capture.getAsk("reading-style")?.answeredAt).toEqual(
        expect.any(Number),
      );
      expect([...restored.values()]).toEqual([]);
      console.info(
        "Chosen-answer receipt",
        JSON.stringify({
          action,
          task: restartedTasks.get("reading")?.closedReason,
          acceptedCardId: restartedTasks.capture.getAsk("reading-style")?.answerCardId,
          acceptedAt,
          answeredAt: restartedTasks.capture.getAsk("reading-style")?.answeredAt,
          savedChoice: cardStore.chosenAction(card.id),
          savedAnswers: cardStore.past(card.id)?.answers,
          handoff,
          pending: handoffs(),
        }),
      );
      cards.dispose();
      restored.dispose();
    },
  );

  // #454: the goal's "the author's report still reaches the first mate". A
  // settle that closes the answer task ends its crewmate's turn, so the
  // first mate's answer_task_closed wake carries the captain's words and
  // the crewmate's line under them.
  it("hands the first mate the captain's words and the crewmate's line when their reply settled the answer", async () => {
    const { tasks, inbox, cards, settle, id } = fixture();
    let closing: Promise<void> | undefined;
    const closeTask = settle.closing.closeTask.bind(settle.closing);
    vi.spyOn(settle.closing, "closeTask").mockImplementation((...args) => {
      closing = closeTask(...args);
      return closing;
    });
    const asked = cards.addMessage(id, "captain", "start the next step with rights kept apart").id;
    const receipt = cards.replyFromCrewmate("reading", {
      cardId: id,
      text: "The next step builds reading style alone; rights get their own review.",
      answersMessage: asked,
      settles: "the next step starts with rights assessed separately",
    });
    expect(receipt).toContain("Your task closes as answered");
    await closing;
    expect(tasks.get("reading")).toMatchObject({ status: "done", closedReason: "answered" });
    expect(inbox.pending(FIRSTMATE_RECIPIENT).map((row) => row.facts)).toEqual([
      expect.objectContaining({
        kind: "answer-closed",
        handoff: expect.objectContaining({
          event: "answer_task_closed",
          choice: expect.objectContaining({ id: "settled-by-reply" }),
          settled: {
            captain: "start the next step with rights kept apart",
            crewmate: "The next step builds reading style alone; rights get their own review.",
          },
        }),
      }),
    ]);
    cards.dispose();
  });
});

/**
 * INF-5555's answer, which its crewmate signed off under the captain's
 * question (INF-5563): the close read "chose \"Done\"" by the captain, Activity
 * said they chose Done, and the first mate was woken as if they had clicked.
 * The card was an answering note with no actions, so the captain never had a
 * Done to press; the close names the crewmate's sign-off.
 */
const SIGNED_OFF_ANSWER: AnswerCard = {
  id: "carried-over",
  title: "All 11 held changes carried over; none merged yet, none lost",
  body: "<p>Yes, all 11 held changes were carried over.</p>",
  actions: [],
};

describe("signing a delivered answer off", () => {
  it("closes the task as the crewmate's sign-off, never as the captain choosing Done", async () => {
    const { tasks, inbox, cards, settle, id } = fixture(SIGNED_OFF_ANSWER);
    let closing: Promise<void> | undefined;
    const closeTask = settle.closing.closeTask.bind(settle.closing);
    vi.spyOn(settle.closing, "closeTask").mockImplementation((...args) => {
      closing = closeTask(...args);
      return closing;
    });
    const asked = cards.addMessage(
      id,
      "captain",
      "ok, i don't need to do anything special, right?",
    ).id;
    const receipt = cards.replyFromCrewmate("reading", {
      cardId: id,
      text: "Right, nothing special from you.",
      answersMessage: asked,
      signsOff: true,
    });
    expect(receipt).toContain("your task closes as answered");
    await closing;
    const record = tasks.get("reading");
    expect(record).toMatchObject({ status: "done", closedReason: "answered" });
    const close = tasks
      .timeline("reading")
      .find((event) => event.data?.status === "done" && event.data?.reason === "answered");
    expect(close).toMatchObject({ actor: "crewmate", text: "signed off under the answer" });
    expect(close?.data?.choice).toBeUndefined();
    if (!record || !close) throw new Error("the answer task did not close");
    expect(taskFeedLine(record, close)?.text).toBe(
      "Its crewmate signed the answer off under your reply",
    );
    // Done on a saved answer wakes no one; neither does its crewmate's sign-off.
    expect(inbox.pending(FIRSTMATE_RECIPIENT)).toEqual([]);
    cards.dispose();
  });
});
