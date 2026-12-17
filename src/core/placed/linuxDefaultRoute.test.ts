import { expect, it } from "vitest";
import { linuxDefaultInterfaces } from "./networkSampler";

it("selects only the active IPv4 /0 route for the INA-59 guest boundary", () => {
  const routes = `Iface Destination Gateway Flags RefCnt Use Metric Mask MTU Window IRTT
eth7 00000000 0102A8C0 0003 0 0 30 00000000 0 0 0
eth6 00000000 64646464 0007 0 0 5 00000080 0 0 0
eth8 00000000 0102A8C0 0002 0 0 40 00000000 0 0 0
eth9 00000000 00000000 0201 0 0 50 00000000 0 0 0
`;
  expect([...linuxDefaultInterfaces(routes)]).toEqual(["eth7"]);
});
