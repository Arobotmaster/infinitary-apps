import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { HostBrowserOpen, HostPageEvents } from "@core/host";
import { describe, expect, it, vi } from "vitest";
import { AskGrants } from "../pageProtocol";
import type { CdpPipe } from "./cdpPipe";
import { type ChromePage, driveChromePage } from "./chromePage";

const png = readFileSync(
  join(__dirname, "../../../../tests/fixtures/chrome-stream-frame/quadrants.png"),
);

describe("INA-33 strict screenshot cleanup", () => {
  it("closes a page after one timed-out screenshot cannot stop its stream", async () => {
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
      if (method === "Runtime.evaluate")
        return { result: { value: params.expression === "document.title" ? "Page" : true } } as T;
      if (method === "Page.stopScreencast" && ++stops >= 2) return new Promise<T>(() => {});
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
      const capture = page.page.capture({ fullPage: false });
      const outcome = capture.catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(5000);
      expect(((await outcome) as Error).message).toContain("did not answer the screenshot");
      await vi.advanceTimersByTimeAsync(1000);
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
