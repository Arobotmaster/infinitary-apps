import { macBookResourcesView } from "@shared/macBookResourceReading";
import { expect, it } from "vitest";
import { resourcesFor } from "./resourceCompatibility";

it("keeps older views on the original resources shape (INA-59)", () => {
  const first = macBookResourcesView.computers[0];
  if (first?.reading.status !== "fresh") throw new Error("Missing resource fixture");
  const network = {
    status: "sampled" as const,
    scope: "guest-default-route" as const,
    sampleMs: 301,
    ageMs: 0,
    rxBytesPerSecond: 0,
    txBytesPerSecond: 0,
  };
  const value = {
    computers: [
      {
        ...first,
        connectionRtt: { status: "fresh", ms: 12, ageMs: 30 },
        reading: { ...first.reading, observation: { ...first.reading.observation, network } },
      },
    ],
  };
  expect(resourcesFor("inf:computers:resources", value, [], false)).toEqual({ computers: [first] });
  expect(
    resourcesFor("inf:computers:resources", value, ["computer-network-telemetry"], false),
  ).toEqual(value);
});
