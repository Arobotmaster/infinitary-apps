import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type FakePage, harness, openPopup, PNG } from "../../../tests/helpers/taskBrowserStandIn";
import type { HostBrowserPage } from "../host";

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
