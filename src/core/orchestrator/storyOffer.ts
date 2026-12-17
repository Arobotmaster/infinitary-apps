import type { Forge, WhichChange } from "../forge";
import { type StoryRequest, storyKeptFor, storyNumberOf } from "../storage/changeProjection";
import type { PresentationLedger } from "./changePresentations";
import type { PublicationOpening } from "./publicationOpening";
import { shownRevision } from "./storyRevisions";

/** The revision a publication sends, the story record it writes and the open request it looks for. */
export type StoryOffer = { revision: number; at: StoryRequest; which: WhichChange | undefined };

/**
 * Which of the branch's requests a publication is for. One that names the base it opens `onto`
 * is for that pair alone (#354): the stories its other requests carry stay with them, and this
 * one takes a record of its own. A story whose own request was onto that base and closed still
 * answers, so the publication says it is no longer open instead of opening another. One that
 * names no base is for the branch's current story, and its request by number.
 */
export async function offerStory(
  tasks: PresentationLedger,
  taskId: string,
  named: number,
  forge: Forge,
  branch: string,
  opening: PublicationOpening | undefined,
): Promise<StoryOffer> {
  const onto = opening?.onto;
  if (!onto) {
    const ledger = tasks.delivery.presentationFor(taskId, branch);
    const number = ledger && storyNumberOf(ledger);
    const known = number ?? opening?.selectedRequest ?? opening?.known;
    return {
      // INF-2509: the revision the author named stands for the host's republication of it.
      revision: (ledger && shownRevision(ledger, named)) ?? named,
      at: number !== undefined ? { number } : { base: ledger?.publication?.base ?? opening?.base },
      which: known !== undefined ? { number: known } : undefined,
    };
  }
  const which = { base: onto.base };
  const stories = tasks.delivery.presentationsOn(taskId, branch);
  const kept = storyKeptFor(stories, onto);
  const revision =
    [...(kept ? [kept] : []), ...stories]
      .map((ledger) => shownRevision(ledger, named))
      .find((shown) => shown !== undefined) ?? named;
  if (!kept || storyNumberOf(kept) === undefined)
    for (const ledger of stories) {
      const number = storyNumberOf(ledger);
      const sent = ledger.published ?? ledger.publication;
      if (number === undefined && !sent) continue;
      // The host may have moved a stacked request onto another base since the app opened it.
      const base =
        number !== undefined && forge.pull ? (await forge.pull(number)).base : sent?.base;
      if (base === undefined || base === onto.base)
        return { revision, at: number !== undefined ? { number } : onto, which };
    }
  tasks.delivery.offerPresentation(taskId, branch, revision, onto);
  return { revision, at: onto, which };
}
