import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type FakePage, harness } from "../../../tests/helpers/taskBrowserStandIn";
import { keptPagesIn } from "./keptPages";

describe("INA-31 Chrome-only browser sessions", () => {
  it("returns the original startup diagnostic and releases its slot", async () => {
    let fail = true;
    const h = harness({ max: 1, refuseOpen: () => fail });
    const first = await h.browsers.forTask("t1").navigate({
      url: "http://localhost:5173/",
      engine: "chrome",
    });
    expect(first.refused).toBe("refused");
    expect(first.startupError).toEqual({ name: "Error", message: "no browser could start" });
    expect(h.guards[0]?.closed).toBe(true);
    fail = false;
    const next = await h.browsers.forTask("t2").navigate({ url: "http://localhost:5173/" });
    expect(next.text).toContain("Opened http://localhost:5173/");
    h.browsers.closeTask("t2");
  });
  it("retains the engine and font configuration when the stopped page reopens after a restart", async () => {
    const taskFolder = scratchDir("chrome-reopen-");
    const kept = keptPagesIn(() => taskFolder);
    const first = harness({ keptPages: kept });
    await first.browsers.forTask("t1").navigate({
      url: "http://localhost:5173/",
      engine: "chrome",
      fontconfig: "/tmp/task-fonts/fonts.conf",
      chromePath: "/opt/chrome-for-testing/chrome",
    });
    first.browsers.closeAll();
    const second = harness({ keptPages: kept });
    expect((await second.browsers.reopen("t1")).ok).toBe(true);
    expect((second.pages[0] as FakePage).opened).toMatchObject({
      engine: "chrome",
      fontconfig: "/tmp/task-fonts/fonts.conf",
      chromePath: "/opt/chrome-for-testing/chrome",
    });
    second.browsers.closeTask("t1");
  });
});
