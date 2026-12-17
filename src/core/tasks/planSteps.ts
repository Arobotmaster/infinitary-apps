import type { PlanPart } from "@shared/planParts";
import type { RequiredAction } from "@shared/requiredActions";
import type { TaskRecord } from "../storage/taskRecords";
import { splitPlanDeclaration } from "./planChain";
import type { TaskService } from "./taskService";

/**
 * A plan's steps for the captain and its parts (docs/required-actions.md,
 * "A plan's steps"; docs/task-graph.md, "An approved plan's chain"): what a
 * plan card declared, kept on the plan as a change's required actions are
 * kept on the change. A change's wait for its merge; a plan's start only on
 * the first mate's start_plan, since whether the captain's choice approved
 * the plan, and what words sent with it change, is the first mate's reading.
 *
 * A step its crewmate marked `now` (`stepsNow`) waits for neither: it is filed
 * at once on any task's card without a merge, as the first mate's own steps
 * are (docs/required-actions.md, "A step the captain needs now"), and the
 * rows that hold it are returned so the caller shows their cards. Filing it
 * leaves the kept declaration as it stands, since only a later card's
 * declaration - a merge card's, or this plan's own below - may replace it.
 * The plan keeps the rest, and a part that needs a step filed now waits on
 * that step's task instead, so start_plan reads the need it drew.
 */
export function keepPlanSteps(
  tasks: Pick<TaskService, "get" | "delivery" | "listWithRequirementFrom">,
  planId: string,
  shown: { id: string; offerId?: string } | undefined,
  {
    requiredActions: actions,
    planParts: parts,
    stepsNow,
  }: {
    requiredActions?: RequiredAction[];
    planParts?: PlanPart[];
    stepsNow?: readonly string[];
  },
): TaskRecord[] {
  if (!shown?.offerId) return [];
  const now = new Set(stepsNow ?? []);
  const filedNow = fileStepsNow(
    tasks,
    planId,
    { cardId: shown.id, offerId: shown.offerId },
    (actions ?? []).filter((step) => now.has(step.id)),
  );
  const taskOf = new Map(
    filedNow.flatMap((row) =>
      (row.delivery?.captainAction?.requirements ?? [])
        .filter((requirement) => requirement.source === planId && now.has(requirement.action.id))
        .map((requirement) => [requirement.action.id, row.id] as const),
    ),
  );
  const onTask = (ref: string) => taskOf.get(ref) ?? ref;
  const later = actions?.filter((step) => !now.has(step.id));
  const keptParts = parts?.map((part) => ({
    ...part,
    needs: part.needs.map((need) => ({ ...need, on: onTask(need.on) })),
  }));
  // Only an answer task's card keeps steps and parts, and never starts them here.
  if (tasks.get(planId)?.shape?.deliverable !== "answer") return filedNow;
  if (later !== undefined || keptParts !== undefined) {
    const declared = splitPlanDeclaration(keptParts ?? [], later ?? []);
    tasks.delivery.declareRequiredActions(planId, {
      cardId: shown.id,
      offerId: shown.offerId,
      actions: declared.actions,
      chain: declared.chain,
    });
    return filedNow;
  }
  // A revision of the card that declared the chain, now declaring none, takes
  // it back, so start_plan files only what the approved card showed.
  if (tasks.get(planId)?.delivery?.requiredActionOffer?.cardId === shown.id)
    tasks.delivery.recordPermissionRecords(planId, { requiredActionOffer: undefined });
  return filedNow;
}

/**
 * Files steps now through the one activation a merged or approved
 * declaration takes, and returns the row holding each step. A step whose
 * task from this source already closed is not filed again: a revised card
 * gets a new offer, which activation would file as a new task, asking the
 * captain to do a done step twice. Its closed row is returned, so the answer
 * says so; asking again takes a new step id.
 */
function fileStepsNow(
  tasks: Pick<TaskService, "get" | "delivery" | "listWithRequirementFrom">,
  sourceId: string,
  offer: { cardId: string; offerId: string },
  steps: RequiredAction[],
): TaskRecord[] {
  if (!steps.length) return [];
  const holderOf = (rows: TaskRecord[], id: string) => {
    const holding = rows.filter((row) =>
      row.delivery?.captainAction?.requirements.some(
        (requirement) => requirement.source === sourceId && requirement.action.id === id,
      ),
    );
    return holding.find((row) => row.status === "open") ?? holding[0];
  };
  const before = tasks.listWithRequirementFrom(sourceId, []);
  const fresh = steps.filter((step) => {
    const row = holderOf(before, step.id);
    return !row || row.status === "open";
  });
  if (fresh.length) tasks.delivery.fileRequiredActionsNow(sourceId, { ...offer, actions: fresh });
  const after = tasks.listWithRequirementFrom(sourceId, []);
  const rows = steps.flatMap((step) => {
    const row = holderOf(after, step.id);
    return row ? [row] : [];
  });
  return [...new Map(rows.map((row) => [row.id, row])).values()];
}
