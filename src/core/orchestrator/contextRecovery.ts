import { inSeatCommands } from "../axi/appToolWords";
import { FirstmateRunbookReads } from "./firstmateRunbookReads";

/**
 * What the first input after a fold says (INF-1712): the summary may have
 * lost what the captain asked and what is waiting on them, so the agent goes
 * on from the app's own record of it. That record is in this same context, as
 * lines (INF-16820): the read it once asked for cost a request and up to 16k
 * tokens on every fold.
 */
export const FOLD_RECOVERY =
  // i18n-exempt: served to the first mate model, not shown to a person
  "Your conversation was just folded into a summary, so this context is complete again, your open work included: the captain's open messages, the open cards and every started task, as the app holds them now, with unstarted tasks only counted, in backlog. Carry on from it, not from the summary alone; you need no list read first, but the one backlog_note names when unstarted tasks matter. Reading reopens nothing and grants no permission.";

/**
 * What the first input after a late turn's cut says (`lateTurnCut.ts`). A
 * model that meets the notes alone can deny it ever read what they stand
 * for, so it hears first that it did.
 */
export const CUT_RECOVERY =
  // i18n-exempt: served to the first mate model, not shown to a person
  "This conversation was quiet for an hour or more, so the app has just shortened its older part: long tool answers and earlier copies of this state are now short notes there. You read all of them in full when they came, and what you said and did from them stands: never say you did not read, check or see one. Each note names the tasks and saved knowledge its text named, so you have seen those. It leaves out every other fact, so finding no trace of something is no sign you never read it: look it up before you answer. This context is complete again. When you need a detail a note no longer holds, run its command again or read its task. If they lack it, the captain's original message may hold it: read that as needed, whole with open_work by ask. Its id is in the task's timeline (tasks with field: timeline, on its older pages), or, if you have sql, in v_captain_messages_v1 by the task's key. Only after reading there say you cannot find something.";

/**
 * Why the next context is complete again, said with it until an input that
 * carries it is read (`FirstmateContext.forTurn`).
 */
export class ContextRecovery {
  private pending: { words: string } | undefined;
  private readonly runbooks = new FirstmateRunbookReads();

  guideRead(id: string, label: string): void {
    this.runbooks.read(id, label);
  }

  folded(): void {
    this.pending = { words: FOLD_RECOVERY };
    this.runbooks.folded();
  }

  /** A fold still unsaid says more: it lost what a cut keeps. */
  cut(): void {
    this.runbooks.deferPendingToFold();
    if (this.pending?.words !== FOLD_RECOVERY) this.pending = { words: CUT_RECOVERY };
  }

  /** The cut copy is not the conversation after all. */
  uncut(): void {
    if (this.pending?.words === CUT_RECOVERY) this.pending = undefined;
  }

  /** A session opened on another id; a resumed original after an unanswered cut keeps its reads. */
  opened(resumed = false): void {
    this.uncut();
    if (!resumed) this.runbooks.opened();
  }

  forget(): void {
    this.pending = undefined;
    this.runbooks.forget();
  }

  /** The next context's own words for it, and what to call once they are read. */
  next(): { said: { recovery?: string }; read: () => void } {
    const now = this.pending;
    // A cut names no guides: calls still in the conversation stay, and unread names wait for the next summary.
    const guides =
      now?.words === CUT_RECOVERY ? { reminder: "", read: () => {} } : this.runbooks.next();
    const words = [now ? inSeatCommands(now.words) : "", guides.reminder].filter(Boolean).join(" ");
    return {
      said: words ? { recovery: words } : {},
      read: () => {
        if (this.pending === now) this.pending = undefined;
        guides.read();
      },
    };
  }
}
