import { macBookResourcesView } from "@shared/macBookResourceReading";
import { placementResourceReadingSchema } from "@shared/resources";
import { expect, it } from "vitest";

it("keeps INA-59 network telemetry out of durable placement readings", () => {
  const reading = macBookResourcesView.computers[0]?.reading;
  if (reading?.status !== "fresh") throw new Error("Missing resource fixture");
  const live = {
    ...reading,
    observation: {
      ...reading.observation,
      network: {
        status: "sampled",
        scope: "host-uplink",
        sampleMs: 2000,
        rxBytesPerSecond: 160689,
        txBytesPerSecond: 26847,
      },
    },
  };
  const saved = placementResourceReadingSchema.parse(live);
  expect(saved.status).toBe("fresh");
  if (saved.status !== "fresh") throw new Error("Expected a fresh reading");
  expect(saved.observation).toEqual(reading.observation);
  expect(live.observation.network.rxBytesPerSecond).toBe(160689);
});
