import { PROTOCOL_VERSION } from "@shared/ipc";
import { macBookResourcesView } from "@shared/macBookResourceReading";
import { expect, it } from "vitest";
import { ComputerResources } from "./computerResources";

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
