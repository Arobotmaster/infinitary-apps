import { fixedHoldWords } from "@shared/holds";
import { englishOf, type Said, said } from "@shared/i18n/said";
import { type KeptPullReview, reviewHolds, reviewWho } from "@shared/pullReview";
import { appTool } from "../axi/appToolWords";
import type { Forge, ForgeChange, ForgePull, ForgeReadiness } from "../forge";
import { numberLabel, placeWords } from "./changeContext";
import type { MergeGuard, MergeStop, PrOutcome } from "./mergeOutcome";
import { heldPullReview } from "./pullReviews";

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** What a merge handed to the host's own merge queue says while the host holds it there. */
export const HOST_QUEUE_WAITING_WORDS = "waiting for the merge queue";

/** The host's own merge queue took the change: nothing merged yet, and the host merges or removes it. */
export function hostQueued(forge: Forge, change: ForgeChange): PrOutcome {
  const place = forge.place ?? "the project's host";
  return {
    ok: false,
    text: `Cannot merge yet - ${HOST_QUEUE_WAITING_WORDS}: ${place} took ${forge.label(change)} into the branch's merge queue at ${change.headSha}. It is queued, not merged: ${place} merges it once the queue's own checks pass, or removes it.`,
    plain: HOST_QUEUE_WAITING_WORDS,
    stop: "host-queue",
  };
}

/** The host removed the change from its own merge queue without merging it: nothing is sent again unasked. */
export function hostRemoved(forge: Forge, change: ForgeChange): PrOutcome {
  const place = forge.place ?? "the project's host";
  return {
    ok: false,
    text: `Cannot merge: ${place} removed ${forge.label(change)} from the branch's merge queue without merging it, and its page there says why. Nothing is sent again at ${change.headSha} unasked: a new version goes to the queue once its repair is declared with ${appTool("check_change")} conflictRepair, and this one goes once more on its crewmate's answer to the removal (${appTool("check_change")}'s answered verdict at this version) when nothing in it is left to change.`,
    plain: "it was removed from the merge queue without merging",
    stop: "host-removed",
  };
}

export function closedUnmerged(forge: Forge, pull: ForgePull): PrOutcome {
  return {
    ok: false,
    text: `Cannot merge: ${numberLabel(forge, pull.number)} was closed without merging.`,
    plain: "its pull request was closed without merging",
    stop: "closed",
  };
}

/** The merge already made: the outcome a put-in answers when nothing is left to send. */
export function alreadyMerged(forge: Forge, pull: ForgePull, approved?: string): PrOutcome {
  const other = otherMergedFacts(
    forge.place,
    numberLabel(forge, pull.number),
    pull.headSha,
    approved,
  );
  return {
    ok: true,
    text: `${numberLabel(forge, pull.number)} is already merged ${placeWords(forge)}.${other.told}`,
    ...other.line,
    receipt: mergedReceipt(pull),
  };
}

export function otherMerged(approved: string, merged: string | undefined): string | undefined {
  return merged !== undefined && merged !== approved ? merged : undefined;
}

/**
 * Every merged result's one reading of the version that went in against the
 * approved one: when they differ, the words the crewmate hears (`told`, with
 * its leading space) and the merge's Activity line saying a push made after
 * the approved version went in too, which the captain sees. Empty when they
 * match or either is unknown.
 */
export function otherMergedFacts(
  place: string | null,
  change: string,
  merged: string | undefined,
  approved: string | undefined,
): { told: string; line?: { line: string; lineSaid: Said } } {
  const newer = approved === undefined ? undefined : otherMerged(approved, merged);
  if (!newer) return { told: "" };
  const lineSaid = place ? said("mergedChangeNewerOn", { change, place }) : undefined;
  return {
    // i18n-exempt: served to the crewmate in the merge answer, stays English
    told: ` ${place ?? "The host"} merged version ${newer}, not the approved version ${approved}: a push landed after the merge was approved, and its work is merged without approval. The task's merge line tells the captain.`,
    ...(lineSaid ? { line: { line: englishOf(lineSaid), lineSaid } } : {}),
  };
}

export function mergedReceipt(pull: ForgePull): NonNullable<PrOutcome["receipt"]> {
  return {
    head: pull.headSha,
    ...(pull.mergedSha ? { sha: pull.mergedSha } : {}),
    already: true,
  };
}

/**
 * The note a merge that keeps its task open leaves on it: the whole text, and
 * the merge's own line as a fact Activity words in the reader's language, as
 * a close's is (docs/i18n.md, "Saved facts").
 */
export function mergedNote(result: PrOutcome) {
  return {
    news: true,
    feed: true,
    actor: "host" as const,
    ...(result.lineSaid ? { data: { feedLine: true, said: result.lineSaid } } : {}),
  };
}

/**
 * A pull request read until GitHub decides whether it can merge `head`: while
 * it reads computing at that head and stays open, it is read again after each
 * of `gaps` in turn (INF-457). The last read comes back with how long the
 * gaps took, and the caller checks it as it would a single read, so a moved
 * head or a closed pull request still stops the merge. Throws as a read does.
 */
export async function readDecided(
  read: () => Promise<ForgePull>,
  head: string,
  gaps: readonly number[],
): Promise<{ pull: ForgePull; waited: number }> {
  let pull = await read();
  let waited = 0;
  for (const gap of gaps) {
    if (
      pull.readiness !== "computing" ||
      pull.state !== "open" ||
      pull.merged ||
      pull.headSha !== head
    )
      break;
    await sleep(gap);
    waited += gap;
    pull = await read();
  }
  return { pull, waited };
}

/**
 * Whether a pull request's branch lives in `project` (owner/name) itself: a
 * merge past the branch rules is never prepared for a fork's branch.
 */
export function branchInProject(pull: ForgePull, project: string): boolean {
  return pull.headRepo?.toLowerCase() === project.toLowerCase();
}

export function readinessStops(
  place: string,
): Record<Exclude<ForgeReadiness, "clean">, { stop: MergeStop; plain: string }> {
  return {
    conflict: { stop: "conflict", plain: "it conflicts with newer work in the project" },
    behind: {
      stop: "behind",
      plain: "it is behind the main branch and must be brought up to date",
    },
    blocked: {
      stop: "protected",
      plain: `${place} holds it for a required review or another rule on the main branch`,
    },
    computing: { stop: "computing", plain: `${place} has not worked out whether it can merge yet` },
    draft: { stop: "draft", plain: "its pull request is a draft" },
  };
}

/** What the pinned pull request's own state says about merging it now; undefined when it may. */
export function readinessStop(
  forge: Forge,
  pull: ForgePull,
  guard: Pick<MergeGuard, "head">,
  /** The review the task keeps for its pull request (`delivery.pullReview`). */
  kept?: KeptPullReview,
): PrOutcome | undefined {
  const label = numberLabel(forge, pull.number);
  const place = forge.place ?? "the project's host";
  if (pull.merged || pull.state !== "open") {
    return {
      ok: false,
      text: `Cannot merge: ${label} is no longer open.`,
      plain: "its pull request is no longer open",
      stop: "closed",
    };
  }
  if (pull.headSha !== guard.head) {
    return {
      ok: false,
      text: `Cannot merge yet: ${label} moved to ${pull.headSha}; the approval covers ${guard.head}.`,
      plain: "it changed after the version you approved",
      stop: "moved",
    };
  }
  if (pull.readiness === "clean") return undefined;
  const { stop, plain } = readinessStops(place)[pull.readiness];
  // A blocked pull request whose review still holds it waits for the
  // reviewers (docs/forge.md, "A review the host requires"); the captain
  // reads who in the kept merge's catalog words, the first mate here. A read
  // that cannot say keeps the review kept for this version, so one
  // unanswered read never turns the wait into another and back.
  const review =
    !pull.review || pull.review.state === "unknown"
      ? (heldPullReview(kept, pull.number, pull.headSha) ?? pull.review)
      : pull.review;
  if (pull.readiness === "blocked" && review && reviewHolds(review)) {
    const who = reviewWho(review);
    // i18n-exempt: tool text the first mate reads, never shown to a person
    const waits = `Cannot merge yet: ${place} holds ${label} for a review (${review.state}${who ? `: ${who}` : ""}).`;
    return { ok: false, text: `${waits} ${fixedHoldWords("host-rules")}`, plain, stop: "review" };
  }
  return {
    ok: false,
    text: `Cannot merge yet: ${place} reads ${label} as ${pull.readiness}. ${fixedHoldWords("host-rules")}`,
    plain,
    stop,
  };
}
