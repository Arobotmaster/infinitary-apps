import type { MergeEffect } from "@shared/cards";
import { everyFailureDiagnosed } from "@shared/checkRepair";
import {
  CHECK_WAITING_TO_START_WORDS,
  checksStillRunning,
  checksWaitingToStart,
  everyFailureOnMain,
  failedBatch,
  noCheckRan,
} from "@shared/checkSnapshot";
import { overridePasses, softHoldWords } from "@shared/holds";
import { offersReviewDraft } from "@shared/pullReview";
import { opensPullRequest } from "@shared/repos";
import { CHECK_WORDS } from "@shared/vocabulary";
import { appTool } from "../axi/appToolWords";
import { CardRefusedError } from "../session/tools";
import type { CrewmateCardsHost } from "./crewmateCards";
import type { CrewSupervisorOptions } from "./crewSupervisorOptions";
import { manualHoldWords } from "./deliveryWakes";

/** What the checks gate reads of a crewmate's cards: the supervisor's options and its card host. */
export type CardChecksDeps = {
  readonly options: CrewSupervisorOptions;
  readonly host: CrewmateCardsHost;
};

/**
 * Read the offered change before binding the card to its exact version.
 * The offer itself is the crew's judgment; only actual check facts hold
 * its merge, and the captain still gives separate consent at the click.
 */
export function pendingCiGate(
  deps: CardChecksDeps,
  taskId: string,
  cardId: string | undefined,
  requested: MergeEffect | undefined,
): Promise<"checked" | "running"> | undefined {
  if (requested?.review) {
    if (!deps.options.reviewGate) return undefined;
    const reviewId = requested.review;
    return deps.options.reviewGate(taskId, reviewId).then((refusal) => {
      if (refusal) throw new CardRefusedError(refusal, "checks", refusal);
      return "checked" as const;
    });
  }
  if (!requested || !opensPullRequest(deps.host.taskDelivery(taskId))) return undefined;
  if (!deps.options.checkCi) return undefined;
  return deps.options.checkCi(taskId).then((result) => {
    const read =
      typeof result === "string" ? { overall: result, recorded: true, problem: undefined } : result;
    if (!read.recorded || read.overall === "no-pr") {
      const why =
        read.problem ??
        (read.overall === "no-pr"
          ? "no open pull request was found for its branch"
          : "the proposed change could not be read");
      throw new CardRefusedError(
        `Card refused: ${why}. Read the proposed change before offering its exact version.${waitingReplyNote(deps.host, taskId)}`,
        "checks",
        why,
      );
    }
    // A pull request merged outside the app has nothing left to check:
    // the captain's click closes the task as merged (FI3-213).
    if (read.overall === "green" || read.overall === "merged") return "checked" as const;
    // The captain's override on the checks lets the card go up at the
    // version it covers; the merge reads the same record.
    const delivery = deps.options.tasks.get(taskId)?.delivery;
    if (
      overridePasses(
        delivery,
        "checks",
        delivery?.headSha,
        delivery?.prNumber === undefined ? undefined : (delivery.prUrl ?? null),
      )
    )
      return "checked" as const;
    // The checks hold a new merge card until the pull request's own checks
    // pass (INF-1891, the captain: "the app turns the merge card down
    // until the pull request's own checks pass"). A revision of the card
    // already up goes up while they run (INF-834 friction 4): its words
    // are the captain's to read now, and its merge waits on its own.
    if (read.overall === "pending" && deps.host.cards.openCompletionCard(taskId, cardId))
      return "running" as const;
    // Failed checks let the card up with Merge anyway beside the merge in
    // two cases: every failed check carries the crewmate's diagnosis
    // (INF-1891, as stable 0.6.1 did), or the default branch's newest run
    // of every failed check failed too (INF-1915 fix 1), which the strip
    // states from that fact, so the crewmate spends no rerun and asks for
    // no reopening and the captain decides on the card: merge now, or
    // wait for main's fix, which the app watches. The offer is still the
    // crew's judgment (INF-1555 F12): the facts stay on the card and hold
    // the merge at the click, never a second readiness declaration.
    if (
      read.overall === "red" &&
      delivery &&
      (everyFailureOnMain(delivery) || everyFailureDiagnosed(delivery))
    )
      return "checked" as const;
    const reading = delivery?.checks;
    const current = reading !== undefined && reading.headSha === delivery?.headSha;
    // Checks a person must start, with nothing else running (INF-4552):
    // held, worded as waiting, with no promise of a wake.
    const waiting =
      read.overall === "pending" && !read.problem && current && !checksStillRunning(reading)
        ? checksWaitingToStart(reading.items)
        : [];
    const state =
      read.overall === "pending" && read.problem
        ? `${CHECK_WORDS.pending} (${read.problem})`
        : waiting.length > 0
          ? CHECK_WAITING_TO_START_WORDS
          : CHECK_WORDS[read.overall];
    // An empty reading with no declaration is pending, never no checks
    // (INF-1955), and so is one where every check skipped (INF-3915): the refusal names the declaration that registers them
    // absent, so a project that runs no checks is not held for a wake
    // that never comes.
    // A failed batch check gets no Merge anyway (INF-3208): no checks
    // override passes a batch.
    const batch =
      read.overall === "red" &&
      delivery?.headSha !== undefined &&
      deps.host.taskDelivery(taskId) === "queue-pr" &&
      failedBatch(delivery, delivery.headSha) !== undefined;
    const empty =
      read.overall === "pending" &&
      current &&
      noCheckRan(reading.items) &&
      !reading.absenceDeclared &&
      !reading.problem;
    // The crew's review draft whose checks skip drafts (docs/forge.md, "A
    // project whose merges need a review"): the click marks it ready, its
    // checks start then, and the kept merge waits on them as on the review.
    if (empty && offersReviewDraft(delivery)) return "checked" as const;
    throw new CardRefusedError(
      `Card refused: the checks read ${state}, not passed; a merge decision must wait. Read them again with ${appTool("check_change")}, fix or wait, and emit the merge card again once they pass.${read.overall === "red" ? ` If they still fail after you tried, it goes up once every failed check at this version carries your diagnosis (${appTool("check_change")} diagnosis), and the app offers Merge anyway on it; when main's newest run of every failed check failed too, the reading says so and the card goes up at once stating that fact, so spend no rerun on it.` : ""}${batch ? " The failed batch check is the batch's: no checks override passes a batch, so it gets no Merge anyway; fix the cause in a new version, which joins the project's next batch once approved." : ""}${empty ? ` No check has run at this version: if this pull request has no checks that run, declare that with ${appTool("check_change")} absentChecks (its version, the evidence and the local gate run at it), and the reading then says no checks; an empty or all-skipped reading alone stays pending.` : ""}${waiting.length > 0 ? ` ${manualHoldWords(waiting)}` : ""}${waitingReplyNote(deps.host, taskId)} ${softHoldWords("checks", "crewmate")}`,
      "checks",
      `its checks read ${state}, not passed`,
      // Only checks still running send the wake the refusal promises: the
      // check watch waits on nothing else (`checksStillRunning`).
      read.overall === "pending" &&
        !empty &&
        !read.problem &&
        (!current || checksStillRunning(reading)),
    );
  });
}

/**
 * The checks hold a completion card back while the captain's reply under
 * one of the task's cards still waits for its author (FI3-643): the
 * refusal asks for the thread answer now, so his reply is not left
 * silent until they pass. The card itself waits for them.
 */
export function waitingReplyNote(host: CardChecksDeps["host"], taskId: string): string {
  return host.cards.threadAwaitingAuthor(taskId)
    ? " The captain's reply in your card's thread is still unanswered: answer it now with reply, in one line saying what you did and who goes next, naming their message in answers_message, and update the card once the proposed change can be read."
    : "";
}
