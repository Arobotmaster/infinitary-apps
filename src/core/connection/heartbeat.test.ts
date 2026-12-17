import { describe, expect, it } from "vitest";
import { beat, newHeartbeat } from "./heartbeat";

/** What may arrive from a device between two of the home's beats: nothing, some bytes (a ping, a pong, part of a request), or its hello. */
const BROUGHT = ["nothing", "bytes", "hello"] as const;
type Brought = (typeof BROUGHT)[number];
const INTERVALS = 8;

function* everyOrder(length: number): Generator<Brought[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const rest of everyOrder(length - 1)) for (const one of BROUGHT) yield [...rest, one];
}

// Rule (docs/connection.md, "Pacing and liveness" and the close codes' 4400): the home cuts a connection as silent at
// the first beat before which a whole interval after an earlier beat brought it nothing from the device; otherwise as
// hello first at the first beat after an earlier one with the device still not welcomed; and at no other beat.
// INF-14289's review of #1487: a pong alone was what the home heard, and on a link that slowed it waits behind a
// whole piece sized for the faster link.
describe("the home's heartbeat over one connection", () => {
  it(`cuts at the first silent interval or the second beat without a hello, in every order of ${INTERVALS} intervals`, () => {
    let orders = 0;
    for (const order of everyOrder(INTERVALS)) {
      const heart = newHeartbeat();
      // The upgrade request's bytes, read before the first beat.
      let read = 517;
      let welcomed = false;
      let cut: { at: number; as: string } | null = null;
      for (const [n, brought] of order.entries()) {
        if (brought !== "nothing") read += brought === "hello" ? 96 : 6;
        if (brought === "hello") welcomed = true;
        const heard = beat(heart, read, welcomed);
        if (heard !== "ping") {
          cut = { at: n, as: heard };
          break;
        }
      }
      // The first beat ends the first interval, so no earlier beat can have heard it silent or waiting for a hello.
      const silent = order.findIndex((brought, n) => n > 0 && brought === "nothing");
      const hello = order.indexOf("hello");
      const noHello = hello === -1 ? (order.length > 1 ? 1 : -1) : hello > 1 ? 1 : -1;
      const expected =
        silent !== -1 && (noHello === -1 || silent <= noHello)
          ? { at: silent, as: "silent" }
          : noHello !== -1
            ? { at: noHello, as: "no-hello" }
            : null;
      expect(cut, order.join(", ")).toEqual(expected);
      orders += 1;
    }
    expect(orders).toBe(BROUGHT.length ** INTERVALS);
  });
});
