import { expect, it } from "vitest";
import { ResourceSampler } from "./resourceSampler";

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
