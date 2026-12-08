import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type FakePage, harness } from "../../../tests/helpers/taskBrowserStandIn";
import { keptPagesIn } from "./keptPages";
import { WebSignIns } from "./webSignIns";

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
    });
    first.browsers.closeAll();
    const second = harness({ keptPages: kept });
    expect((await second.browsers.reopen("t1")).ok).toBe(true);
    expect((second.pages[0] as FakePage).opened).toMatchObject({
      engine: "chrome",
      fontconfig: "/tmp/task-fonts/fonts.conf",
    });
    second.browsers.closeTask("t1");
  });
  it("uses the stopped Chrome configuration when the CLI opens after a restart", async () => {
    const folder = scratchDir("chrome-cli-reopen-");
    const kept = keptPagesIn(() => folder);
    const first = harness({ keptPages: kept });
    await first.browsers.forTask("t1").navigate({
      url: "http://localhost:5173/",
      engine: "chrome",
      fontconfig: "/tmp/task-fonts/fonts.conf",
    });
    first.browsers.closeAll();
    const second = harness({ keptPages: kept });
    const result = await second.browsers
      .forTask("t1")
      .navigate({ url: "http://localhost:5173/next" });
    expect(result.refused).toBeUndefined();
    expect(second.pages[0]?.opened).toMatchObject({
      engine: "chrome",
      fontconfig: "/tmp/task-fonts/fonts.conf",
    });
    second.browsers.closeTask("t1");
  });
  it("keeps manual sign-in on the isolated page and does not offer shared sign-ins", async () => {
    const signIns = new WebSignIns(scratchDir("chrome-sign-ins-"), () => 1000);
    signIns.record("localhost:5173", { automatic: true });
    const h = harness({ signIns });
    const browser = h.browsers.forTask("t1");
    const opened = await browser.navigate({
      url: "http://localhost:5173/account",
      engine: "chrome",
    });
    expect(opened.refused).toBeUndefined();
    expect(h.pages).toHaveLength(1);
    const request = {
      site: "localhost:5173",
      reason: "Sign in",
      after: "Continue",
      signIn: true as const,
    };
    const asked = await h.browsers.requestHelp("t1", request);
    expect(asked.ok).toBe(true);
    if (!asked.ok) throw new Error(asked.text);
    expect(h.browsers.savedSignInFor("t1", "localhost:5173")).toBeUndefined();
    expect((await h.browsers.grantSavedSignIn("t1", asked.handle)).ok).toBe(false);
    expect(await h.browsers.takeControl("t1", asked.handle)).toEqual({ ok: true });
    expect(h.pages).toHaveLength(1);
    expect(h.pages[0]?.closed).toBe(false);
    expect(await h.browsers.returnControl("t1", asked.handle)).toEqual({ ok: true });
    h.browsers.closeTask("t1");
  });
  it("keeps Chrome when the captain opens a project page after the session stops", async () => {
    const h = harness({
      serve: async (folder) => ({
        folder,
        origin: "http://127.0.0.1:41000",
        close: () => undefined,
      }),
    });
    const browser = h.browsers.forTask("t1");
    await browser.navigate({
      url: "http://localhost:5173/",
      engine: "chrome",
      fontconfig: "/tmp/task-fonts/fonts.conf",
    });
    await browser.close();
    const opened = await h.browsers.openPage("t1", { folder: "/project", path: "index.html" });
    expect(opened.ok).toBe(true);
    expect(h.pages.at(-1)?.opened).toMatchObject({
      engine: "chrome",
      fontconfig: "/tmp/task-fonts/fonts.conf",
    });
    h.browsers.closeAll();
  });

  it("closes the project server once when strict reopening fails", async () => {
    let fail = false;
    let closed = 0;
    const h = harness({
      refuseOpen: () => fail,
      serve: async (folder) => ({
        folder,
        origin: "http://127.0.0.1:41000",
        close: () => {
          closed += 1;
        },
      }),
    });
    const browser = h.browsers.forTask("t1");
    await browser.navigate({ url: "http://localhost:5173/", engine: "chrome" });
    await browser.close();
    fail = true;
    const answer = await h.browsers.openPage("t1", { folder: "/project", path: "index.html" });
    expect(answer).toMatchObject({ ok: false, text: "Error: no browser could start" });
    expect(closed).toBe(1);
    h.browsers.closeAll();
    expect(closed).toBe(1);
  });
  it("preserves prior grants at quit without giving them to strict Chrome", async () => {
    const signIns = new WebSignIns(scratchDir("chrome-grants-"), () => 1000);
    const record = signIns.record("localhost:5173", { automatic: true });
    const folder = scratchDir("chrome-kept-grants-");
    const kept = keptPagesIn(() => folder);
    const h = harness({ signIns, keptPages: kept });
    const browser = h.browsers.forTask("t1");
    await browser.navigate({ url: "http://localhost:5173/" });
    await browser.close();
    await browser.navigate({ url: "http://localhost:5173/", engine: "chrome" });
    expect(h.browsers.fact("t1")).not.toHaveProperty("saved");
    h.browsers.closeAll();
    expect(kept.read("t1")?.saved).toEqual({ "localhost:5173": record.id });
  });
});
