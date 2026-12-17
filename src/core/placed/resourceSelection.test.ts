import { expect, it, vi } from "vitest";
import { ComputerResourceFeed } from "./computerResourceFeed";

it("keeps the INA-59 resource cadence when the selected work socket changes", async () => {
  vi.useFakeTimers();
  let selected: (deviceId: string) => void = () => {};
  let contacted: (contact: { deviceId: string }) => void = () => {};
  const refresh = vi.fn(async () => ({ status: "unknown", reason: "missing" }) as const);
  const feed = new ComputerResourceFeed({
    resources: {
      read: () => ({ status: "unknown", reason: "missing" }),
      refresh,
      sampledAt: () => undefined,
    },
    computers: () => [{ computerId: "work", label: "Work computer" }],
    onComputers: () => () => {},
    onContact: (listener) => {
      contacted = listener;
      return () => {};
    },
    onSelection: (listener) => {
      selected = listener;
      return () => {};
    },
    emit: () => {},
    now: () => Date.now(),
  });
  try {
    feed.read();
    await vi.advanceTimersByTimeAsync(0);
    expect(refresh).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    contacted({ deviceId: "work" });
    await vi.advanceTimersByTimeAsync(999);
    expect(refresh).toHaveBeenCalledTimes(2);
    selected("work");
    await vi.advanceTimersByTimeAsync(1);
    expect(refresh).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(refresh).toHaveBeenCalledTimes(3);
  } finally {
    feed.dispose();
    vi.useRealTimers();
  }
});
