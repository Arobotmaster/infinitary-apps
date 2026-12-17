import { expect, it } from "vitest";
import {
  approvalOf,
  branchOf,
  EXPORT,
  home,
  LEGEND,
  PARSER,
  REPO,
} from "../../../tests/helpers/ownBatchesHome";
import { HEAD, settleWorld, standingApproval, TASK } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import type { BatchesOptions } from "../batches/batches";
import { renderWake } from "./wakes";

// A fresh offer at the rebuilt head must re-enter the batch; a previous instruction is not a permanent hold.
it("admits the fresh project decision after the task was told to rebuild", async () => {
  const at = home();
  at.repos.recordBatch(REPO, {
    ...at.record(),
    rebuilds: [
      {
        taskId: LEGEND.id,
        head: PARSER.head,
        on: PARSER.head,
        branch: branchOf(PARSER),
        members: [{ taskId: PARSER.id, head: PARSER.head }],
        at: 2,
      },
    ],
  });
  at.approve(LEGEND, approvalOf(LEGEND, { issuer: "autonomy", questionHead: LEGEND.head }));
  await at.pass();
  expect([...at.record().line, ...(at.record().open?.members ?? [])].map((m) => m.head)).toContain(
    LEGEND.head,
  );
});

// The merge-offer rule binds even the project fallback to the offered commit.
it("a stopped version calls for a fresh offer rather than carrying approval", () => {
  const words = renderWake({
    facts: {
      kind: "kept-merge-stopped",
      issuer: "autonomy",
      head: LEGEND.head,
      wait: "repair",
      place: "GitHub",
      text: "Branch advanced",
      exactOffer: true,
    },
  });
  expect(words).toContain("new merge offer");
  expect(words).not.toContain("impact none");
});

// The same exact-head rule reaches both batch recovery wakes, not just the merge gate.
it("enqueues fresh-offer guidance for a rebuild and a sent-back project decision", async () => {
  const at = home();
  at.approve(PARSER);
  at.approve(EXPORT, approvalOf(EXPORT, { issuer: "autonomy", questionHead: EXPORT.head }));
  await at.pass();
  at.approve(LEGEND, approvalOf(LEGEND, { issuer: "autonomy", questionHead: LEGEND.head }));
  const open = at.record().open!;
  const { rebuild } = (at.batches() as unknown as { options: BatchesOptions }).options;
  rebuild?.({
    change: { taskId: LEGEND.id, head: LEGEND.head },
    reason: "Clashes with the date parser",
    told: {
      taskId: LEGEND.id,
      head: LEGEND.head,
      branch: open.branch,
      on: open.head,
      members: open.members.map(({ taskId, head }) => ({ taskId, head })),
      at: 2,
    },
    open,
    carries: open.members.map(({ taskId, title }) => ({ taskId, title })),
  });
  at.forge.report([{ name: "integration", state: "failure" }]);
  await at.pass();
  await at.batches().answer(REPO, {
    action: "send-back",
    head: open.head,
    changes: [{ taskId: EXPORT.id, reason: "The exported date loses its time zone" }],
  });
  for (const [kind, change] of [
    ["batch-rebuild", LEGEND],
    ["batch-sent-back", EXPORT],
  ] as const) {
    const wake = at.heard.steered.find(
      (e) => e.taskId === change.id && e.wake.facts.kind === kind,
    )?.wake;
    expect(wake?.facts).toMatchObject({ kind, head: change.head, exactOffer: true });
    const words = renderWake(wake!);
    expect(words).toContain("new merge offer");
    expect(words).not.toContain("impact none");
  }
});

// The captain's re-offer choice keeps an approval waiting without spending it while the revised card is read.
it("keeps a direction approval during the recheck and invalidates it once its grant is gone", async () => {
  const direction = {
    id: "d-meter",
    revision: 1,
    words: "Merge meter-only changes",
    head: HEAD,
    row: 2,
    cardId: "card-done",
  };
  let checking = true;
  const world = settleWorld({ mergeDecision: () => (checking ? "checking" : undefined) });
  seedDelivery(world.tasks, TASK, {
    mergeAuthorization: standingApproval({ issuer: "direction", direction }),
  });
  await world.kept.runMergeAuthorization(TASK);
  expect(world.tasks.get(TASK)?.delivery?.mergeAuthorization?.status).toBe("standing");
  checking = false;
  await world.kept.runMergeAuthorization(TASK);
  expect(world.tasks.get(TASK)?.delivery?.mergeAuthorization?.status).toBe("invalidated");
  expect(world.log.filter((line) => line.startsWith("merge:"))).toEqual([]);
});

it("retains the green batch during a recheck and sends only after its answer", async () => {
  let checking = false;
  const at = home(undefined, { mergeDecision: () => (checking ? "checking" : undefined) });
  at.approve(PARSER, approvalOf(PARSER, { issuer: "autonomy", questionHead: PARSER.head }));
  await at.pass();
  const head = at.record().open!.head;
  checking = true;
  at.forge.report([{ name: "integration", state: "success" }], "clean");
  await at.pass();
  expect(at.record().open?.head).toBe(head);
  expect(at.forge.calls.filter((call) => call.startsWith("putIn"))).toEqual([]);
  checking = false;
  await at.pass();
  expect(at.forge.calls.filter((call) => call.startsWith("putIn"))).toHaveLength(1);
});

// INF-14302: a new direction made every waiting direction approval read as
// no longer covered, and the batch left those changes out before anything
// asked the merge question again. The batch waits for the kept merge's run,
// which asks again at the same version, and goes on once the answer is read.
it("keeps a direction-approved change in its batch while its question is asked again, starting that run once", async () => {
  const direction = {
    id: "d-meter",
    revision: 1,
    words: "Merge meter-only changes",
    head: PARSER.head,
    row: 2,
    cardId: "card-done",
  };
  let row: number | undefined = 2;
  const answer = { head: PARSER.head, version: "merge1", stateSha: "", contextSha: "" };
  const at = home(undefined, {
    mergeDecision: () =>
      row === undefined ? undefined : { ...answer, row, choice: "merge:d:d-meter" },
  });
  at.approve(PARSER, approvalOf(PARSER, { issuer: "direction", direction }));
  await at.pass();
  const head = at.record().open?.head;
  expect(head).toBeDefined();
  at.forge.report([{ name: "integration", state: "success" }], "clean");
  row = undefined;
  await at.pass();
  await at.pass();
  expect(at.members()).toEqual([PARSER.id]);
  expect(at.record().open?.head).toBe(head);
  expect(at.forge.calls.filter((call) => call.startsWith("putIn"))).toEqual([]);
  expect(at.heard.ran).toEqual([PARSER.id]);
  row = 2;
  await at.pass();
  expect(at.forge.calls.filter((call) => call.startsWith("putIn"))).toHaveLength(1);
});
