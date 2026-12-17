import type { StoryRequest } from "../storage/changeProjection";

/** How `ChangePresentations` opens or updates a change's publication, as its caller asks. */
export type PublicationOpening = {
  draft?: boolean;
  /** A merge-card walk for a selected request may update it, never open a replacement. */
  selectedRequest?: number;
  /** The branch the change targets when it opens (INF-1873); an open change keeps its own. */
  base?: string;
  /**
   * The base the caller named and the open request found onto it, if any (#354): the publication
   * is for that pair alone. Absent where the caller named none.
   */
  onto?: StoryRequest & { base: string };
  /** The request the task names for the branch, where its story went to none yet. */
  known?: number;
  /** Recheck and consume the caller's publication authority after preflight, before uploads. */
  beforePublish?: (head: string) => void;
  /** Re-read the approved address at the plain branch publication boundaries. */
  branchOrigin?: () => string | null;
  /** Whether Careful's records complete no-mistakes' review, test and document at this version. */
  attests?: (head: string) => boolean;
  /** A crewmate asked for the review record where a check outside the project's files reads it. */
  record?: boolean;
  /** The ref this Mac holds the branch at when not under its own name (INF-2490). */
  source?: string;
};
