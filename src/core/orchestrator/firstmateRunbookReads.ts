import { FIRSTMATE_GUIDES } from "../prompts/firstmateGuides";

export class FirstmateRunbookReads {
  private readonly guides = new Map<string, string>();
  // A new conversation can follow a fold even after the recovery input was read.
  private lastFold: readonly string[] = [];
  private pending: readonly string[] = [];

  read(id: string, name: string): void {
    // Runbook ids that can match built-in keys are already lowercase. A built-in
    // guide wins over such an id, so keep the lookup that reached this runbook.
    this.guides.set(id, Object.hasOwn(FIRSTMATE_GUIDES, id) ? JSON.stringify(name.trim()) : id);
  }

  folded(): void {
    this.lastFold = [...this.guides.values()];
    this.pending = this.lastFold;
  }

  opened(): void {
    this.pending = this.lastFold;
    this.lastFold = [];
    this.guides.clear();
  }

  forget(): void {
    this.lastFold = [];
    this.pending = [];
    this.guides.clear();
  }

  recovery(prefix: string): { words: string; read: () => void } {
    const guides = this.pending;
    // i18n-exempt: served to the first mate model, not shown to a person
    const reminder = guides.length
      ? `Runbook guides read before the summary: ${guides.join(", ")}. Read any that still apply.`
      : "";
    return {
      words: [prefix, reminder].filter(Boolean).join(" "),
      read: () => {
        if (this.pending === guides) this.pending = [];
      },
    };
  }
}
