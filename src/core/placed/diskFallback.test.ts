import { PROTOCOL_VERSION } from "@shared/ipc";
import { expect, it } from "vitest";
import { ComputerResources } from "./computerResources";

it("keeps INA-59 disk receipts and an idle reading across work socket fallback", async () => {
  let selected: (deviceId: string) => void = () => {};
  let finish!: (value: unknown) => void;
  const pending = new Promise<unknown>((resolve) => {
    finish = resolve;
  });
  const requests: unknown[] = [];
  const epoch = "9b2f4c1e-6a3d-4e8b-9f17-2c5d8a0e4b61";
  const receipt = { epoch, through: 2, volumes: [1] };
  const pause = {
    epoch,
    through: 2,
    volumes: [1],
    pauses: ["eed0fad6-6a3d-4e8b-9f17-2c5d8a0e4b61"],
  };
  const disk = { epoch, sequence: 3, disk: { incomplete: false, volumes: [] } };
  const resources = new ComputerResources({
    local: { read: async () => ({ epoch, sequence: 1, status: "unknown", reason: "unavailable" }) },
    work: {
      ask: async (_device, _order, args) => {
        requests.push(args ?? []);
        return requests.length === 1 ? pending : disk;
      },
      inReach: () => true,
      version: () => ({
        contract: PROTOCOL_VERSION,
        takesWork: true,
        changes: ["idle-disk-observation"],
      }),
      onWorkDevice: () => () => {},
      onWorkSelection: (listener) => {
        selected = listener;
        return () => {};
      },
    },
  });
  try {
    resources.acknowledgeDisk("work", receipt);
    resources.acknowledgeDisk("work", pause);
    let reading: unknown = "waiting";
    resources.pollDisk("work", (sample) => {
      reading = sample;
    });
    await Promise.resolve();
    selected("work");
    finish(disk);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(reading).toEqual(disk);
    expect(requests[0]).toEqual([{ ...receipt, pauses: pause.pauses }]);
    await resources.refresh("work");
    expect(requests[1]).toEqual([{ ...receipt, pauses: pause.pauses }]);
  } finally {
    resources.dispose();
  }
});
