import type { PlanPart } from "@shared/planParts";
import type { RequiredAction } from "@shared/requiredActions";
import { CardRefusedError } from "../session/tools";
import type { TaskRecord } from "../storage/taskRecords";
import { TaskService } from "../tasks/taskService";

/**
 * What a crewmate's card does with the steps only the captain can do that it
 * declares, said to its author (docs/required-actions.md, "A step the captain
 * needs now"): a step is never invisible to the crewmate that wrote it, so
 * the tool's answer names which steps are filed now, which wait for the
 * plan's approval and which nothing files.
 */

/**
 * Refuses a step marked `now` that could not be filed at once: one on a merge
 * card, whose steps wait for its merge; one that waits for an answer, an
 * event or a tag, which only start_plan reads; and one that waits on a part
 * of the plan, which is filed only at the approval.
 */
export function checkStepsNow(
  steps: readonly RequiredAction[],
  stepsNow: readonly string[],
  { merges, parts }: { merges: boolean; parts: readonly PlanPart[] },
): void {
  const now = new Set(stepsNow);
  const marked = steps.filter((step) => now.has(step.id));
  const [first] = marked;
  if (!first) return;
  const refuse = (words: string): never => {
    throw new CardRefusedError(`Card refused: ${words}`, "shape", words);
  };
  // i18n-exempt: a refusal served to the card's author, never shown to a person
  if (merges)
    refuse(
      `step ${first.id} carries now, but a merge card's steps wait for its merge. Leave now out, or show the step on a card without a merge.`,
    );
  for (const step of marked) {
    // i18n-exempt: a refusal served to the card's author, never shown to a person
    if (step.when || step.waits_for || step.moment || step.moment_tag)
      refuse(
        `step ${step.id} carries now and a when, waits_for or moment, which only a step kept for the plan's approval takes. A step filed now waits only on the tasks its prerequisites name.`,
      );
    const part = parts.find((one) => step.prerequisites.includes(one.id));
    // i18n-exempt: a refusal served to the card's author, never shown to a person
    if (part)
      refuse(
        `step ${step.id} carries now but waits on part ${part.id}, which is filed only once the captain approves the plan. Leave now out, or name only existing tasks in its prerequisites.`,
      );
  }
}

/**
 * The sentence the card's answer adds about its steps: each step filed now
 * with its task's key, and the steps that wait, in the order declared. Empty
 * when the card declares no step or is a merge card.
 */
export function stepsAnswerWords(
  steps: readonly RequiredAction[],
  filed: readonly { row: TaskRecord; shown: boolean }[],
  { merges, answer }: { merges: boolean; answer: boolean },
): string {
  if (merges || !steps.length) return "";
  const byStep = new Map(
    filed.flatMap(({ row, shown }) =>
      (row.delivery?.captainAction?.requirements ?? []).map(
        (requirement) =>
          [
            requirement.action.id,
            { key: row.key || row.id, shown, closed: TaskService.isClosed(row) },
          ] as const,
      ),
    ),
  );
  const nowWords = steps.flatMap((step) => {
    const one = byStep.get(step.id);
    if (!one) return [];
    if (one.closed)
      // i18n-exempt: served only to the crewmate that declared the steps
      return [
        ` Step ${step.id} was filed before as ${one.key}, which has closed, so nothing filed it again and the card says it is closed. To ask the captain for it again, give the step a new id.`,
      ];
    // i18n-exempt: served only to the crewmate that declared the steps
    return [
      ` Step ${step.id} is filed now as ${one.key}, on a card of its own that ${one.shown ? "is up now" : "goes up once the work it waits on is done"}, with its command or instructions and where to do it. Its outcome reaches the first mate; to wait for it, report with waits_on naming ${one.key}.`,
    ];
  });
  const left = steps.filter((step) => !byStep.has(step.id)).map((step) => step.id);
  // i18n-exempt: served only to the crewmate that declared the steps
  const named = left.length === 1 ? `Step ${left[0]}` : `Steps ${left.join(", ")}`;
  // i18n-exempt: served only to the crewmate that declared the steps
  const leftWords = !left.length
    ? ""
    : answer
      ? ` ${named} ${left.length === 1 ? "waits" : "wait"} for the captain's approval of this plan and ${left.length === 1 ? "is" : "are"} not runnable yet: the card lists ${left.length === 1 ? "it" : "them"} under its body, and each gets a card of its own only once the first mate starts the approved plan. A step the captain needs before then, such as an administrator command, takes now: true.`
      : ` ${named} ${left.length === 1 ? "is" : "are"} drawn on this card only: no merge or approval on it files ${left.length === 1 ? "it" : "them"}. A step the captain needs takes now: true, which files it with a card of its own.`;
  return `${nowWords.join("")}${leftWords}`;
}
