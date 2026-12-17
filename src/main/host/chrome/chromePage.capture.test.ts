import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TASK_BROWSER_COMMAND_MS } from "@core/browser/crewmateCommands";
import type { HostBrowserOpen, HostPageEvents } from "@core/host";
import { describe, expect, it, vi } from "vitest";
import { type FakePage, harness } from "../../../../tests/helpers/taskBrowserStandIn";
import { AskGrants } from "../pageProtocol";
import type { CdpPipe } from "./cdpPipe";
import { type ChromePage, driveChromePage } from "./chromePage";

const png = readFileSync(
  join(__dirname, "../../../../tests/fixtures/chrome-stream-frame/quadrants.png"),
);

describe("INA-33 strict screenshot cleanup", () => {
  it("cancels the real host path when the core deadline follows privacy inspection", async () => {
    const h = harness();
    const browser = h.browsers.forTask("t1");
    await browser.navigate({ url: "https://keys.example/", engine: "chrome" });
    const fake = h.pages[0] as FakePage;
    (fake as import("@core/host").HostBrowserPage).engine = {
      kind: "chrome",
      version: "158.0.8127.107",
    };
    const handle = { session: h.browsers.session, generation: 1 };
    await h.browsers.takeControl("t1", handle);
    await h.browsers.returnControl("t1", handle);
    let releaseNodes!: (value: Awaited<ReturnType<typeof fake.nodes>>) => void;
    let nodesEntered!: () => void;
    const nodesStarted = new Promise<void>((resolve) => {
      nodesEntered = resolve;
    });
    fake.nodes = () => {
      nodesEntered();
      return new Promise((resolve) => {
        releaseNodes = resolve;
      });
    };
    let metricsEntered!: () => void;
    let releaseMetrics!: () => void;
    const metricsStarted = new Promise<void>((resolve) => {
      metricsEntered = resolve;
    });
    const metricsWait = new Promise<void>((resolve) => {
      releaseMetrics = resolve;
    });
    const methods: string[] = [];
    const send = async <T>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
      methods.push(method);
      if (method === "Target.getTargetInfo") return { targetInfo: { targetId: "target-1" } } as T;
      if (method === "Page.getFrameTree")
        return { frameTree: { frame: { id: "target-1", loaderId: "loader-1" } } } as T;
      if (method === "Runtime.evaluate")
        return { result: { value: params.expression === "document.title" ? "Page" : true } } as T;
      if (method === "Page.getLayoutMetrics") {
        metricsEntered();
        await metricsWait;
        return { cssVisualViewport: { pageX: 0, pageY: 0 } } as T;
      }
      return {} as T;
    };
    const events = new Proxy({} as HostPageEvents, { get: () => () => undefined });
    const open = {
      ...events,
      engine: "chrome",
      allow: () => true,
      onRefused: () => undefined,
    } as unknown as HostBrowserOpen;
    const host = await driveChromePage({
      pipe: { send } as unknown as CdpPipe,
      sessionId: "session-1",
      targetId: "target-1",
      events,
      open,
      viewport: { width: 1280, height: 800 },
      cookies: {} as never,
      clipboard: {
        readText: () => "",
        keep: () => undefined,
        clear: () => undefined,
        empty: () => true,
      },
      grants: new AskGrants(async () => undefined),
      pictureFromStream: false,
      showWindow: async () => undefined,
      claims: () => false,
      close: () => undefined,
    });
    await host.prepared;
    host.message(
      "Page.lifecycleEvent",
      { frameId: "target-1", loaderId: "loader-1", name: "firstContentfulPaint" },
      "session-1",
    );
    (fake as import("@core/host").HostBrowserPage).capture = host.page.capture;
    const pending = browser.capture({ reason: "Verify the page" });
    await nodesStarted;
    releaseNodes([]);
    await metricsStarted;
    h.fire(TASK_BROWSER_COMMAND_MS);
    expect((await pending).text).toContain("did not photograph the page within 30 seconds");
    releaseMetrics();
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(methods).not.toContain("Page.captureScreenshot");
    await browser.close();
  });

  it.each(["unanswered", "refused", "restore-exception"])("closes on %s", async (mode) => {
    const gone = vi.fn();
    const close = vi.fn();
    const events = new Proxy({ onGone: gone } as unknown as HostPageEvents, {
      get: (target, key) => (key in target ? Reflect.get(target, key) : () => undefined),
    });
    const open = {
      ...events,
      engine: "chrome",
      allow: () => true,
      onRefused: () => undefined,
    } as unknown as HostBrowserOpen;
    let page: ChromePage | undefined;
    let stops = 0;
    const send = async <T>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
      if (method === "Target.getTargetInfo") return { targetInfo: { targetId: "target-1" } } as T;
      if (method === "Page.getFrameTree")
        return { frameTree: { frame: { id: "target-1", loaderId: "loader-1" } } } as T;
      if (method === "Runtime.evaluate") {
        if (mode === "restore-exception" && String(params.expression).includes("top: 120,"))
          return {
            exceptionDetails: {
              text: "Uncaught",
              exception: { description: "Error: scroll failed" },
            },
          } as T;
        return { result: { value: params.expression === "document.title" ? "Page" : true } } as T;
      }
      if (method === "Page.getLayoutMetrics")
        return {
          cssVisualViewport: { pageX: 0, pageY: 120 },
          cssContentSize: { width: 1280, height: 800 },
        } as T;
      if (method === "Page.stopScreencast" && ++stops >= 2 && mode !== "restore-exception") {
        if (mode === "refused") throw new Error("stop refused");
        return new Promise<T>(() => {});
      }
      if (method === "Page.startScreencast" && params.format === "png")
        queueMicrotask(() =>
          page?.message(
            "Page.screencastFrame",
            {
              data: png.toString("base64"),
              sessionId: 1,
              metadata: { deviceWidth: 1280, deviceHeight: 800 },
            },
            "session-1",
          ),
        );
      return {} as T;
    };
    page = await driveChromePage({
      pipe: { send } as unknown as CdpPipe,
      sessionId: "session-1",
      targetId: "target-1",
      events,
      open,
      viewport: { width: 1280, height: 800 },
      cookies: {} as never,
      clipboard: {
        readText: () => "",
        keep: () => undefined,
        clear: () => undefined,
        empty: () => true,
      },
      grants: new AskGrants(async () => undefined),
      pictureFromStream: true,
      showWindow: async () => undefined,
      claims: () => false,
      close,
    });
    await page.prepared;
    page.message(
      "Page.lifecycleEvent",
      { frameId: "target-1", loaderId: "loader-1", name: "firstContentfulPaint" },
      "session-1",
    );
    vi.useFakeTimers();
    try {
      const capture = page.page.capture({ fullPage: mode === "restore-exception" });
      const outcome = capture.catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(mode === "unanswered" ? 5000 : 1);
      expect(((await outcome) as Error).message).toContain(
        mode === "unanswered" ? "did not answer the screenshot" : "did not finish cleanup",
      );
      if (mode === "unanswered") await vi.advanceTimersByTimeAsync(1000);
      expect(close).toHaveBeenCalledTimes(1);
      expect(gone).toHaveBeenCalledWith(
        "The previous screenshot did not finish cleanup; reopen the browser.",
      );
      expect(page.alive()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
