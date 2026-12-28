import { guideArgs } from "../pi/appReads";
import { FIRSTMATE_GUIDES } from "../prompts/firstmateGuides";

type PendingGuideRecovery = {
  readonly entries: Map<string, string>;
  readonly fromSummaryOnly: boolean;
  readonly clearLastSummary: boolean;
};

export class FirstmateRunbookReads {
  private readonly sinceSummary = new Map<string, string>();
  // Kept past a summary's read so a conversation opened from it still gets the names once.
  private lastSummary = new Map<string, string>();
  private lastSummaryOnly = false;
  private pending: PendingGuideRecovery | undefined;

  read(id: string, name: string): void {
    // A built-in guide wins over a matching id, and guideArgs rejects ids past its limit,
    // so fall back to the lookup word that reached this runbook when id cannot reopen it.
    const fallback =
      Object.hasOwn(FIRSTMATE_GUIDES, id.trim().toLowerCase()) ||
      !guideArgs.safeParse({ name: id }).success;
    this.sinceSummary.set(id, fallback ? JSON.stringify(name.trim()) : id);
  }

  folded(): void {
    const next = new Map<string, string>();
    if (this.pending) {
      for (const [id, label] of this.pending.entries) next.set(id, label);
    }
    for (const [id, label] of this.sinceSummary) next.set(id, label);
    this.sinceSummary.clear();
    this.lastSummary = next;
    this.lastSummaryOnly = true;
    this.pending =
      next.size > 0 ? { entries: next, fromSummaryOnly: true, clearLastSummary: false } : undefined;
  }

  /** Hold any unread reminder for the next summary so a cut turn names no guides and consumes none. */
  deferPendingToFold(): void {
    if (!this.pending) return;
    const merged = new Map(this.pending.entries);
    for (const [id, label] of this.sinceSummary) merged.set(id, label);
    this.sinceSummary.clear();
    for (const [id, label] of merged) this.sinceSummary.set(id, label);
    this.pending = undefined;
  }

  opened(): void {
    const next = new Map<string, string>(this.lastSummary);
    const hadSince = this.sinceSummary.size > 0;
    for (const [id, label] of this.sinceSummary) next.set(id, label);
    const fromSummaryOnly = next.size > 0 && this.lastSummaryOnly && !hadSince;
    this.sinceSummary.clear();
    // Retain the merged set until a replacement conversation actually reads it.
    this.lastSummary = next;
    this.lastSummaryOnly = fromSummaryOnly;
    this.pending =
      next.size > 0 ? { entries: next, fromSummaryOnly, clearLastSummary: true } : undefined;
  }

  forget(): void {
    this.sinceSummary.clear();
    this.lastSummary.clear();
    this.lastSummaryOnly = false;
    this.pending = undefined;
  }

  next(): { reminder: string; read: () => void } {
    const current = this.pending;
    if (!current || current.entries.size === 0) return { reminder: "", read: () => {} };
    const names = [...current.entries.values()].join(", ");
    // i18n-exempt: served to the first mate model, not shown to a person
    const reminder = current.fromSummaryOnly
      ? `Runbook guides read before the summary: ${names}. Read any that still apply.`
      : `Runbook guides read earlier: ${names}. Read any that still apply.`;
    return {
      reminder,
      read: () => {
        if (this.pending !== current) return;
        this.pending = undefined;
        if (current.clearLastSummary) {
          this.lastSummary.clear();
          this.lastSummaryOnly = false;
        }
      },
    };
  }
}
