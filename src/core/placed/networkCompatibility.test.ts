import { PROTOCOL_VERSION } from "@shared/ipc";
import { macBookResourcesView } from "@shared/macBookResourceReading";
import { expect, it } from "vitest";
import { ComputerResources } from "./computerResources";
import { NetworkSampler } from "./networkSampler";

it("waits for a complete post-selection network window (INA-59)", async () => {
  const fixture = macBookResourcesView.computers[0]?.reading;
  if (fixture?.status !== "fresh") throw new Error("Missing resource fixture");
  let clock = 0;
  let count = 0;
  const network = new NetworkSampler(
    async () => ({
      scope: "guest-default-route",
      at: clock,
      counters: [
        {
          name: "eth7",
          identity: "eth7",
          rx: 2958928545n + BigInt(++count) * 46502n,
          tx: 326468069n + BigInt(count) * 17052n,
        },
      ],
    }),
    () => clock,
  );
  expect(await network.read()).toEqual({ status: "unknown", reason: "missing" });
  clock = 1_000;
  expect(await network.read()).toMatchObject({ status: "sampled" });
  let sequence = fixture.observation.sequence;
  let select: (deviceId: string) => void = () => {};
  const resources = new ComputerResources({
    local: { read: async () => fixture.observation },
    work: {
      ask: async () => ({
        ...fixture.observation,
        sequence: ++sequence,
        network: await network.read(),
      }),
      inReach: () => true,
      version: () => ({ contract: PROTOCOL_VERSION, takesWork: true }),
      onWorkDevice: () => () => {},
      onWorkSelection: (listener) => {
        select = listener;
        return () => {};
      },
    },
    now: () => clock,
  });
  try {
    select("work");
    clock += 1;
    const first = await resources.refresh("work");
    expect(first.status).toBe("fresh");
    if (first.status !== "fresh") throw new Error("Expected a fresh reading");
    expect(first.observation.network).toEqual({ status: "unknown", reason: "missing" });
    clock += 1_000;
    const second = await resources.refresh("work");
    expect(second.status).toBe("fresh");
    if (second.status !== "fresh") throw new Error("Expected a fresh reading");
    expect(second.observation.network).toMatchObject({
      status: "sampled",
      rxBytesPerSecond: 46502,
      txBytesPerSecond: 17052,
    });
  } finally {
    resources.dispose();
  }
});

it("keeps CPU and memory when a worker sends an invalid optional network reading (INA-59)", async () => {
  const fixture = macBookResourcesView.computers[0]?.reading;
  if (fixture?.status !== "fresh") throw new Error("Missing resource fixture");
  const resources = new ComputerResources({
    local: { read: async () => fixture.observation },
    work: {
      ask: async () => ({ ...fixture.observation, network: { status: "sampled", sampleMs: -1 } }),
      inReach: () => true,
      version: () => ({ contract: PROTOCOL_VERSION, takesWork: true }),
      onWorkDevice: () => () => {},
    },
    now: () => 1_000,
  });
  try {
    const reading = await resources.refresh("work");
    expect(reading.status).toBe("fresh");
    if (reading.status !== "fresh") throw new Error("Expected a fresh resource reading");
    expect(reading.observation.cpu).toEqual(fixture.observation.cpu);
    expect(reading.observation.memory).toEqual(fixture.observation.memory);
    expect(reading.observation.network).toBeUndefined();
  } finally {
    resources.dispose();
  }
});

it("marks independently expired INA-59 network data stale while CPU remains fresh", async () => {
  const fixture = macBookResourcesView.computers[0]?.reading;
  if (fixture?.status !== "fresh") throw new Error("Missing resource fixture");
  let clock = 0;
  const resources = new ComputerResources({
    local: {
      read: async () => ({
        ...fixture.observation,
        network: {
          status: "sampled",
          scope: "guest-default-route",
          sampleMs: 1000,
          ageMs: 9999,
          rxBytesPerSecond: 46502,
          txBytesPerSecond: 17052,
        },
      }),
    },
    work: {
      ask: async () => undefined,
      inReach: () => true,
      version: () => ({ contract: PROTOCOL_VERSION, takesWork: true }),
      onWorkDevice: () => () => {},
    },
    now: () => clock,
  });
  try {
    await resources.refresh(null);
    clock = 2;
    const reading = resources.read(null);
    expect(reading).toMatchObject({
      status: "fresh",
      observation: {
        cpu: fixture.observation.cpu,
        network: { status: "unknown", reason: "stale" },
      },
    });
  } finally {
    resources.dispose();
  }
});

it("requires age on an INA-59 sampled network observation", async () => {
  const { networkObservationSchema } = await import("@shared/resources");
  const sample = {
    status: "sampled",
    scope: "guest-default-route",
    sampleMs: 1000,
    rxBytesPerSecond: 46502,
    txBytesPerSecond: 17052,
  };
  expect(networkObservationSchema.safeParse(sample).success).toBe(false);
  expect(networkObservationSchema.safeParse({ ...sample, ageMs: 0 }).success).toBe(true);
});
