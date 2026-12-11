import { describe, expect, it } from "vitest";
import { NetworkSampler } from "./networkSampler";

describe("network counters (INA-59)", () => {
  it("computes both directions from two recorded counter readings", async () => {
    // WSL counter readings, with a controlled monotonic interval.
    const readings = [
      {
        scope: "guest-default-route" as const,
        at: 1_000,
        counters: [{ name: "eth7", identity: "eth7", rx: 2958928545n, tx: 326468069n }],
      },
      {
        scope: "guest-default-route" as const,
        at: 2_000,
        counters: [{ name: "eth7", identity: "eth7", rx: 2958975047n, tx: 326485121n }],
      },
    ];
    const sampler = new NetworkSampler(
      async () => readings.shift(),
      () => 2_000,
    );
    expect(await sampler.read()).toEqual({ status: "unknown", reason: "missing" });
    expect(await sampler.read()).toEqual({
      status: "sampled",
      scope: "guest-default-route",
      sampleMs: 1_000,
      ageMs: 0,
      rxBytesPerSecond: 46_502,
      txBytesPerSecond: 17_052,
    });
  });

  it("rebuilds its baseline after a missing reading or a changed interface", async () => {
    const eth7 = {
      scope: "guest-default-route" as const,
      at: 1_000,
      counters: [{ name: "eth7", identity: "eth7", rx: 2958975047n, tx: 326485121n }],
    };
    const eth6 = {
      scope: "guest-default-route" as const,
      at: 2_000,
      counters: [{ name: "eth6", identity: "eth6", rx: 177758814681n, tx: 537682781513n }],
    };
    const readings = [eth7, eth6, undefined, { ...eth6, at: 3_000 }, { ...eth6, at: 9_000 }];
    const sampler = new NetworkSampler(async () => readings.shift());
    expect(await sampler.read()).toEqual({ status: "unknown", reason: "missing" });
    expect(await sampler.read()).toEqual({ status: "unknown", reason: "missing" });
    expect((await sampler.read()).status).toBe("unknown");
    expect(await sampler.read()).toEqual({ status: "unknown", reason: "missing" });
    expect(await sampler.read()).toEqual({ status: "unknown", reason: "missing" });
  });

  it("drops an in-flight counter snapshot when the work connection changes", async () => {
    const snapshot = {
      scope: "guest-default-route" as const,
      at: 1_000,
      counters: [{ name: "eth7", identity: "eth7", rx: 2958975047n, tx: 326485121n }],
    };
    let finish!: (value: typeof snapshot) => void;
    const delayed = new Promise<typeof snapshot>((resolve) => {
      finish = resolve;
    });
    let calls = 0;
    const sampler = new NetworkSampler(() =>
      ++calls === 1 ? delayed : Promise.resolve({ ...snapshot, at: 2_000 }),
    );
    const old = sampler.read();
    sampler.reset();
    const shared = sampler.read();
    finish(snapshot);
    expect(await shared).toEqual({ status: "unknown", reason: "missing" });
    expect(await old).toEqual({ status: "unknown", reason: "missing" });
    expect(await sampler.read()).toEqual({ status: "unknown", reason: "missing" });
  });

  it("keeps a real zero and drops a counter reset", async () => {
    // WSL /proc/net/dev readings from the guest's default interface.
    const readings = [
      {
        scope: "guest-default-route" as const,
        at: 37.861206,
        counters: [{ name: "eth7", identity: "eth7", rx: 2958975137n, tx: 326485211n }],
      },
      {
        scope: "guest-default-route" as const,
        at: 338.847958,
        counters: [{ name: "eth7", identity: "eth7", rx: 2958975137n, tx: 326485211n }],
      },
      {
        scope: "guest-default-route" as const,
        at: 638.847958,
        counters: [{ name: "eth7", identity: "eth7", rx: 2958928545n, tx: 326468069n }],
      },
    ];
    const sampler = new NetworkSampler(async () => readings.shift());
    expect(await sampler.read()).toEqual({ status: "unknown", reason: "missing" });
    expect(await sampler.read()).toMatchObject({
      status: "sampled",
      scope: "guest-default-route",
      rxBytesPerSecond: 0,
      txBytesPerSecond: 0,
    });
    expect(await sampler.read()).toEqual({ status: "unknown", reason: "missing" });
  });
});
