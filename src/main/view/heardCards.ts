/**
 * The other Mac's cards as last heard, named here, before this Mac's approver
 * shapes them (`MacApprover.shown`): a window draws them shaped whether they
 * came in a push or in the list it reads at its start or after a reload, and
 * sees them shaped again when this Mac's standing changes (`again`).
 */
export class HeardCards {
  private cards: unknown;
  private pushes = 0;

  constructor(private readonly shown: (cards: unknown) => unknown) {}

  /** A push's cards: always the newest, so they become the cards heard. */
  pushed(cards: unknown): unknown {
    this.pushes += 1;
    this.cards = cards;
    return this.shown(cards);
  }

  /** Taken as a list read goes out, so its answer can tell whether a push overtook it. */
  reading(): number {
    return this.pushes;
  }

  /**
   * A list read's cards, shaped. They become the cards heard unless a push
   * arrived while the read was out, since that push is newer, as the
   * window's own stack keeps it (`readCardsAgain`).
   */
  listed(cards: unknown, reading: number): unknown {
    if (reading === this.pushes) this.cards = cards;
    return this.shown(cards);
  }

  /** The cards heard, shaped again; undefined before any came. */
  again(): unknown {
    return this.cards === undefined ? undefined : this.shown(this.cards);
  }
}
