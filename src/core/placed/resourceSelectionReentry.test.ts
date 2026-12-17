import { expect, it, vi } from "vitest";
import { ComputerResourceFeed } from "./computerResourceFeed";

it("keeps one INA-59 refresh timer when selection changes inside a load request", async () => {
  vi.useFakeTimers();
  let selected: (deviceId: string) => void = () => {};
  let first = true;
  const refresh = vi.fn(async () => ({ status: "unknown", reason: "missing" }) as const);
  const feed = new ComputerResourceFeed({
    resources: {
      read: () => ({ status: "unknown", reason: "missing" }),
      refresh,
      sampledAt: () => undefined,
    },
    computers: () => [{ computerId: "work", label: "Work computer" }],
    onComputers: () => () => {},
    onContact: () => () => {},
    onSelection: (listener) => {
      selected = listener;
      return () => {};
    },
    refreshLoad: async () => {
      if (first) {
        first = false;
        selected("work");
      }
    },
    emit: () => {},
    now: () => Date.now(),
  });
  try {
    feed.read();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(refresh).toHaveBeenCalledTimes(4);
    expect(vi.getTimerCount()).toBe(1);
  } finally {
    feed.dispose();
    vi.useRealTimers();
  }
});
