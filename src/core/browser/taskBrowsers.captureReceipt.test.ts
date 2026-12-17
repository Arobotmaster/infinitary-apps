import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type FakePage, harness, openPopup, PNG } from "../../../tests/helpers/taskBrowserStandIn";
import type { HostBrowserPage } from "../host";
import { KEY_HIDDEN } from "../keyFormats";
import { TASK_BROWSER_COMMAND_MS } from "./crewmateCommands";

describe("INA-31 screenshot receipts", () => {
  it("keeps the photographed page's identity when a popup becomes current during capture", async () => {
    const { browsers, pages } = harness();
    const browser = browsers.forTask("t1");
    await browser.navigate({ url: "http://localhost:5173/" });
    const first = pages[0] as FakePage;
    (first as HostBrowserPage).engine = { kind: "chrome", version: "158.0.8127.107" };
    let finish: (() => void) | undefined;
    let started: (() => void) | undefined;
    const captureStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    first.capture = async () => {
      started?.();
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      return { png: PNG, width: 1280, height: 800 };
    };
    const pending = browser.capture({});
    await captureStarted;
    const second = openPopup(first, "http://localhost:5173/other");
    expect(second).toBeDefined();
    if (second) (second as HostBrowserPage).engine = { kind: "edge", version: "158.0.8127.107" };
    finish?.();
    const result = await pending;
    expect(result.page?.url).toBe("http://localhost:5173/");
    expect(result.capture).toMatchObject({
      task: "t1",
      session: browsers.session,
      generation: 1,
      page: 1,
      engine: { kind: "chrome", version: "158.0.8127.107" },
      mode: "viewport",
    });
    expect(result.picture).toBeDefined();
    if (!result.picture) throw new Error("The screenshot was not saved");
    expect(result.capture?.sha256).toBe(
      createHash("sha256").update(readFileSync(result.picture.path)).digest("hex"),
    );
    await browser.close();
  });
  it("keeps the first strict original when a screenshot name is reused", async () => {
    const h = harness();
    const browser = h.browsers.forTask("t1");
    await browser.navigate({ url: "http://localhost:5173/", engine: "chrome" });
    const page = h.pages[0] as FakePage;
    (page as HostBrowserPage).engine = { kind: "chrome", version: "158.0.8127.107" };
    page.pageTitle = "Previous document title";
    page.capture = async () => ({
      png: PNG,
      width: 1280,
      height: 800,
      document: { targetId: "target-1", frameId: "frame-1", loaderId: "loader-1", title: "" },
    });
    const first = await browser.capture({ name: "receipt" });
    expect(first, JSON.stringify(first)).toHaveProperty("picture");
    if (!first.picture) throw new Error("The first picture was not saved");
    expect(first.page?.title).toBe("");
    expect(first.text).not.toContain("Previous document title");
    expect(first.capture?.attribution).toEqual({
      method: "cdp-1.3-best-effort",
      targetId: "target-1",
      frameId: "frame-1",
      loaderId: "loader-1",
      limitation: "not-an-atomic-pixel-binding",
    });
    page.capture = async () => ({
      png: Buffer.concat([PNG, Buffer.from("changed")]),
      width: 1280,
      height: 800,
      document: { targetId: "target-1", frameId: "frame-1", loaderId: "loader-1", title: "" },
    });
    const second = await browser.capture({ name: "receipt" });
    expect(second.picture).toBeDefined();
    expect(second.picture?.path).not.toBe(first.picture.path);
    expect(readFileSync(first.picture.path).equals(Buffer.from(PNG))).toBe(true);
    expect(createHash("sha256").update(readFileSync(first.picture.path)).digest("hex")).toBe(
      first.capture?.sha256,
    );
    await browser.close();
  });
  it("redacts a checked title and address after a browser handback", async () => {
    const h = harness();
    const browser = h.browsers.forTask("t1");
    await browser.navigate({ url: "https://keys.example/", engine: "chrome" });
    const page = h.pages[0] as FakePage;
    (page as HostBrowserPage).engine = { kind: "chrome", version: "158.0.8127.107" };
    const handle = { session: h.browsers.session, generation: 1 };
    await h.browsers.takeControl("t1", handle);
    await h.browsers.returnControl("t1", handle);
    const key = ["github", "pat", "11FIXTURE0INVENTED0NOT0A0KEY0000000"].join("_");
    page.current = `https://keys.example/tokens/${key}?tab=new`;
    page.capture = async () => ({
      png: PNG,
      width: 1280,
      height: 800,
      document: {
        targetId: "target-1",
        frameId: "frame-1",
        loaderId: "loader-1",
        title: `Token ${key}`,
      },
    });
    const picture = await browser.capture({ reason: "Verify the saved page" });
    expect(picture.page?.title).toBe(`Token ${KEY_HIDDEN}`);
    expect(picture.page?.url).toBe(`https://keys.example/tokens/${KEY_HIDDEN}`);
    expect(picture.text).not.toContain(key);
    expect(picture.text).not.toContain("tab=new");
    page.capture = async () => ({
      png: PNG,
      width: 1280,
      height: 800,
      document: {
        targetId: "target-1",
        frameId: "frame-1",
        loaderId: "loader-1",
        title: page.current,
      },
    });
    const addressTitle = await browser.capture({ reason: "Verify the page title" });
    expect(addressTitle.page?.title).toBe(`https://keys.example/tokens/${KEY_HIDDEN}`);
    expect(addressTitle.text).not.toContain(key);
    expect(addressTitle.text).not.toContain("tab=new");
    await browser.close();
  });
  it("does not capture or retain an image when privacy inspection answers after the command deadline", async () => {
    const h = harness();
    const browser = h.browsers.forTask("t1");
    await browser.navigate({ url: "https://keys.example/", engine: "chrome" });
    const page = h.pages[0] as FakePage;
    (page as HostBrowserPage).engine = { kind: "chrome", version: "158.0.8127.107" };
    const handle = { session: h.browsers.session, generation: 1 };
    await h.browsers.takeControl("t1", handle);
    await h.browsers.returnControl("t1", handle);
    let entered!: () => void;
    let release!: (value: Awaited<ReturnType<typeof page.nodes>>) => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    page.nodes = () => {
      entered();
      return new Promise((resolve) => {
        release = resolve;
      });
    };
    const notesBefore = [...h.notes];
    const pending = browser.capture({ reason: "Verify the page" });
    await started;
    h.fire(TASK_BROWSER_COMMAND_MS);
    expect((await pending).text).toContain("did not photograph the page within 30 seconds");
    release([]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(page.effects.filter((effect) => effect.startsWith("capture"))).toEqual([]);
    expect(existsSync(join(h.evidence, "t1"))).toBe(false);
    expect(h.notes).toEqual(notesBefore);
    await browser.close();
  });
  it("cancels the host capture when the formal command deadline passes", async () => {
    const h = harness();
    const browser = h.browsers.forTask("t1");
    await browser.navigate({ url: "https://keys.example/", engine: "chrome" });
    const page = h.pages[0] as FakePage;
    (page as HostBrowserPage).engine = { kind: "chrome", version: "158.0.8127.107" };
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    let hostSignal: AbortSignal | undefined;
    (page as HostBrowserPage).capture = async (options) => {
      hostSignal = options.signal;
      entered();
      await delayed;
      if (!hostSignal?.aborted) page.effects.push("late capture");
      return null;
    };
    const pending = browser.capture({ reason: "Verify the page" });
    await started;
    h.fire(TASK_BROWSER_COMMAND_MS);
    expect((await pending).text).toContain("did not photograph the page within 30 seconds");
    expect(hostSignal?.aborted).toBe(true);
    release();
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(page.effects).not.toContain("late capture");
    await browser.close();
  });
  it("explains screenshot cleanup closure for either page of a Chrome session", async () => {
    const h = harness();
    const browser = h.browsers.forTask("t1");
    await browser.navigate({ url: "http://localhost:5173/", engine: "chrome" });
    const first = h.pages[0] as FakePage;
    const second = openPopup(first, "http://localhost:5173/other") as FakePage;
    const reason = "The previous screenshot did not finish cleanup; reopen the browser.";
    second.opened.onGone(reason);
    expect(second.closed).toBe(true);
    expect((await browser.inspect({})).text).toContain(reason);
    first.opened.onGone(reason);
    expect(first.closed).toBe(true);
    expect((await browser.inspect({})).text).toContain(reason);
  });
  it("refuses a screenshot if the document navigates during capture", async () => {
    const { browsers, pages } = harness();
    const browser = browsers.forTask("t1");
    await browser.navigate({ url: "http://localhost:5173/" });
    const page = pages[0] as FakePage;
    page.capture = async () => {
      await page.load("http://localhost:5173/other");
      return { png: PNG, width: 1280, height: 800 };
    };
    const result = await browser.capture({});
    expect(result.refused).toBe("refused");
    expect(result.picture).toBeUndefined();
    expect(result.capture).toBeUndefined();
    await browser.close();
  });
  it("refuses a same-address error document committed during capture", async () => {
    const { browsers, pages } = harness();
    const browser = browsers.forTask("t1");
    await browser.navigate({ url: "http://localhost:5173/" });
    const page = pages[0] as FakePage;
    page.capture = async () => {
      page.opened.onDocumentChanged?.();
      page.opened.onLoadFailed("http://localhost:5173/");
      return { png: PNG, width: 1280, height: 800 };
    };
    const answer = await browser.capture({});
    expect(answer.refused).toBe("refused");
    expect(answer.picture).toBeUndefined();
    await browser.close();
  });
});
