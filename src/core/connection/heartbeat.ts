/**
 * What the home's heartbeat hears of one connection (docs/connection.md,
 * "Pacing and liveness"): every byte read from the device since the last
 * beat, not only a pong. A pong answers a ping sent behind what the outbox
 * had already written, sized by the rate the link had before it slowed, so on
 * a link that slowed it may wait longer than a beat; the device's own pings
 * and requests come the other way, behind none of it.
 */
export type Heartbeat = {
  /** The device's bytes read at the last beat; unset before the first, which hears no silence. */
  read: number | undefined;
  /** A beat has passed since the connection opened, so the next cuts one still without a hello. */
  waitedForHello: boolean;
};

export function newHeartbeat(): Heartbeat {
  return { read: undefined, waitedForHello: false };
}

/**
 * One beat, given how many bytes the home has read from the device so far:
 * `silent` when none arrived since the last beat, `no-hello` when a whole
 * beat passed without the device's hello being welcomed, and otherwise
 * `ping`, the heartbeat's own ping going out.
 */
export function beat(
  heart: Heartbeat,
  read: number,
  welcomed: boolean,
): "silent" | "no-hello" | "ping" {
  if (read === heart.read) return "silent";
  if (!welcomed && heart.waitedForHello) return "no-hello";
  heart.waitedForHello = true;
  heart.read = read;
  return "ping";
}
