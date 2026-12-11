import { macBookResourcesView } from "@shared/macBookResourceReading";
import { PLACEMENT_DEMANDS, placementSnapshotSchema } from "@shared/placement";
import { computerResourceReadingSchema } from "@shared/resources";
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
        ageMs: 0,
        rxBytesPerSecond: 160689,
        txBytesPerSecond: 26847,
      },
    },
  };
  expect(computerResourceReadingSchema.safeParse(live).success).toBe(true);
  const saved = placementSnapshotSchema.parse({
    version: 1,
    at: 1_000,
    computerId: "chosen",
    computerName: "This computer",
    physicalComputerId: "a".repeat(64),
    orderId: "prepare:footer",
    demand: PLACEMENT_DEMANDS.standard,
    model: { provider: "openai-codex", id: "gpt-6-astra" },
    acceptedFallback: false,
    requirements: { tools: ["git"], systems: ["macos"], profile: "standard" },
    candidateCount: 1,
    candidates: [
      {
        computerId: "chosen",
        name: "This computer",
        physicalComputerId: null,
        rejections: [],
        missingTools: [],
        reading: live,
        factsAgeMs: null,
        capacity: null,
        reserved: { cpu: 0, memoryBytes: 0 },
        remaining: null,
        model: null,
        preferenceRank: null,
      },
    ],
  }).candidates[0]?.reading;
  expect(saved?.status).toBe("fresh");
  if (saved?.status !== "fresh") throw new Error("Expected a fresh reading");
  expect(saved.observation).toEqual(reading.observation);
  expect(live.observation.network.rxBytesPerSecond).toBe(160689);
});
