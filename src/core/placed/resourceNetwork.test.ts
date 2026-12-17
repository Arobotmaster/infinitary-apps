import { expect, it } from "vitest";
import { ResourceSampler } from "./resourceSampler";

it("publishes a late completed INA-59 network sample on the next resource read", async () => {
  let clock = 0;
  let count = 0;
  let finish!: (value: {
    status: "sampled";
    scope: "guest-default-route";
    sampleMs: number;
    ageMs: number;
    rxBytesPerSecond: number;
    txBytesPerSecond: number;
  }) => void;
  const pending = new Promise<Parameters<typeof finish>[0]>((resolve) => {
    finish = resolve;
  });
  const next = new Promise<Parameters<typeof finish>[0]>(() => {});
  let reads = 0;
  const sampler = new ResourceSampler({
    memory: () => ({ totalBytes: 8 * 1024 ** 3, freeBytes: 3 * 1024 ** 3 }),
    cpus: () => {
      const n = ++count;
      return [
        {
          model: "Recorded CPU",
          speed: 0,
          times: { user: n * 70, nice: 0, sys: n * 120, idle: n * 60, irq: 0 },
        },
      ];
    },
    now: () => clock,
    wait: async (ms) => {
      clock += ms;
    },
    network: { read: () => (++reads === 1 ? pending : next), reset: () => {} },
  });
  try {
    const first = await sampler.read();
    expect(first).toMatchObject({
      status: "sampled",
      network: { status: "unknown", reason: "missing" },
    });
    finish({
      status: "sampled",
      scope: "guest-default-route",
      sampleMs: 1000,
      ageMs: 20,
      rxBytesPerSecond: 46502,
      txBytesPerSecond: 17052,
    });
    await pending;
    clock += 2_000;
    const second = await sampler.read();
    expect(second).toMatchObject({
      status: "sampled",
      network: { status: "sampled", rxBytesPerSecond: 46502, txBytesPerSecond: 17052 },
    });
    if (second.status !== "sampled" || second.network?.status !== "sampled")
      throw new Error("Expected a network sample");
    expect(second.network.ageMs).toBe(2_020);
    clock += 10_001;
    const expired = await sampler.read();
    expect(expired).toMatchObject({
      status: "sampled",
      network: { status: "unknown", reason: "stale" },
    });
  } finally {
    sampler.dispose();
  }
});

it("keeps CPU and memory available while the INA-59 network sample is slow", async () => {
  let clock = 0;
  let count = 0;
  let finish!: () => void;
  const network = new Promise<{ status: "unknown"; reason: "missing" }>((resolve) => {
    finish = () => resolve({ status: "unknown", reason: "missing" });
  });
  const sampler = new ResourceSampler({
    memory: () => ({ totalBytes: 8 * 1024 ** 3, freeBytes: 3 * 1024 ** 3 }),
    cpus: () => {
      const n = ++count;
      return [
        {
          model: "Recorded CPU",
          speed: 0,
          times: { user: n * 70, nice: 0, sys: n * 120, idle: n * 60, irq: 0 },
        },
      ];
    },
    now: () => clock,
    wait: async (ms) => {
      clock += ms;
    },
    network: { read: () => network, reset: () => {} },
  });
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<{ status: "timeout" }>((resolve) => {
      deadline = setTimeout(() => resolve({ status: "timeout" }), 1_000);
    });
    const reading = await Promise.race([sampler.read(), timeout]);
    expect(reading).toMatchObject({
      status: "sampled",
      sampleMs: 250,
      cpu: { logicalCpus: 1, idleFraction: 0.24 },
      memory: { totalBytes: 8 * 1024 ** 3, freeBytes: 3 * 1024 ** 3 },
      network: { status: "unknown", reason: "missing" },
    });
  } finally {
    clearTimeout(deadline);
    finish();
    sampler.dispose();
  }
});
