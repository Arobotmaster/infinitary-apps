import { type DeadlineTimer, LOAD_CLOCK_TICK_MS, tickedLoadClock } from "./loadClock";

/**
 * The time this worker ran: the load clock's core (`loadClock.ts`) at a whole
 * processor's share, so it follows the wall clock except while the worker is
 * stalled, of which at most two ticks count. One per worker, ticked by a timer
 * of its own and taken before any test can fake the timers.
 */
const running = (() => {
  const clock = tickedLoadClock(performance.now.bind(performance), () => 1);
  setInterval(clock.tick, LOAD_CLOCK_TICK_MS).unref();
  return clock;
})();

/**
 * A home's heartbeat (`ConnectionOptions.beatEvery`) on the time this worker
 * ran, for the connection's tests, whose devices run in the home's own process.
 * A stall of that process - a long garbage collection in a worker that has run
 * hundreds of files - holds the devices with the home, and on the wall clock
 * the beat that comes as it ends finds nothing from the device and cuts it,
 * though it had no time to send anything. Here the stall counts at most two
 * ticks, so the device answers before the beat judges it, and a device that
 * stops reading still answers nothing and is cut.
 */
export function beatOnRunningTime(beat: () => void, ms: number): () => void {
  let timer: DeadlineTimer;
  const arm = () => {
    timer = running
      .timer(() => {
        arm();
        beat();
      }, running.now() + ms)
      .unref();
  };
  arm();
  return () => timer.cancel();
}
