/**
 * Tells listeners that the connection a computer's work uses changed to
 * another of the same computer's. The new one has measured no round trip yet,
 * so its reading restarts, and a listener that read the old one's rate or
 * latency learns the computer's figures now come from another connection.
 */
export function workSelection(options: {
  /** The connection the computer's work currently uses, if any. */
  selected: (deviceId: string) => { out: { resetHeartbeatRtt(): void } } | undefined;
  onProblem: (message: string) => void;
}) {
  const listeners = new Set<(deviceId: string) => void>();
  return {
    onSelection(listener: (deviceId: string) => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Call when a connection that held the selection leaves; `wasSelected` is read before it does. */
    notifyFallback(deviceId: string, wasSelected: boolean): void {
      if (!wasSelected) return;
      const selected = options.selected(deviceId);
      selected?.out.resetHeartbeatRtt();
      if (!selected) return;
      for (const listener of [...listeners]) {
        try {
          listener(deviceId);
        } catch (error) {
          // i18n-exempt: a problem line for the log, never shown.
          options.onProblem(`a work listener failed: ${(error as Error).message}`);
        }
      }
    },
  };
}
