import { computerResourcesSchema } from "@shared/resources";
import { contractChange, listsChange } from "./contractChanges";

const NETWORK_TELEMETRY = contractChange("computer-network-telemetry");

export function resourcesFor(
  channel: string,
  value: unknown,
  changes: readonly string[] | undefined,
  local: boolean,
): unknown {
  if (channel !== "inf:computers:resources" || local || listsChange(changes, NETWORK_TELEMETRY))
    return value;
  const parsed = computerResourcesSchema.safeParse(value);
  if (!parsed.success) return value;
  return {
    computers: parsed.data.computers.map(({ connectionRtt: _rtt, ...computer }) => {
      if (computer.reading.status !== "fresh") return computer;
      const { network: _network, ...observation } = computer.reading.observation;
      return { ...computer, reading: { ...computer.reading, observation } };
    }),
  };
}
