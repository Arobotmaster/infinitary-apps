import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { HostBrowserFrame, HostPageEvents } from "@core/host";
import { describe, expect, it } from "vitest";
import {
  AskGrants,
  type ProtocolPage,
  protocolCommands,
  protocolMessage,
  protocolState,
  streamCapture,
} from "./pageProtocol";
import { cropPng } from "./pngCrop";
import { PageFrames, type SessionSend } from "./taskBrowserFrames";

/**
 * Pictures from the page's picture stream (INF-9921's approved plan,
 * approach stop-flashes: on Linux a picture never brings Chrome's minimized
 * window onto the screen; docs/task-browser.md, "Installed browser
 * engines"). The engine is a stand-in that answers the protocol as Chrome
 * does: its stream sends frames once started, and a frame already on its
 * way still arrives before the stop's answer. Real Chrome on Linux is
 * driven by chromeEngine.integration.test.ts and the task's live proof.
 */

/** A real frame Chrome's stream sent for a 1280x800 page, cut to the sizes each case needs. */
const chromeFrame = readFileSync(
  join(__dirname, "../../../tests/fixtures/chrome-stream-frame/quadrants.png"),
);
const frameOf = (width: number, height: number): Buffer =>
  cropPng(chromeFrame, { x: 0, y: 0, width, height });
/** The start of a JPEG, as the watched stream sends. */
const JPEG = "/9j/4AAQSkZJRgABAQ";

const OWN = { width: 640, height: 400 };
const CONTENT = { width: 640, height: 800 };

function engine(scrollY: number, drawn = false) {
  const calls: string[] = [];
  const watched: HostBrowserFrame[] = [];
  let scroll = scrollY;
  let laidOut = { ...OWN };
  let frame = 0;
  let streaming: string | undefined;
  let delayedStop: (() => Promise<void>) | undefined;
  let delayedMetrics: (() => Promise<void>) | undefined;
  let failStop = false;
  let failRestore = false;
  let failScrollRestore = false;
  let scrollException: "initial" | "restore" | undefined;
  const events = new Proxy({} as HostPageEvents, { get: () => () => undefined });
  /** The frames a PNG stream sends once started, for the size the page is laid out at. */
  let next: (size: { width: number; height: number }) => string[] = () => [];
  const send = (data: string): void => {
    frame += 1;
    protocolMessage(shared, state, "Page.screencastFrame", {
      data,
      sessionId: frame,
      metadata: { deviceWidth: laidOut.width, deviceHeight: laidOut.height },
    });
  };
  const shared: ProtocolPage = {
    sendTo: async <T>(method: string, params: Record<string, unknown> = {}) => {
      if (method === "Page.screencastFrameAck") return {} as T;
      const expression = String(params.expression ?? "");
      if (method === "Runtime.evaluate" && expression.includes("scrollTo")) {
        const destination = Number(/top: ([\d.]+)/.exec(expression)?.[1]);
        if (
          (scrollException === "initial" && destination === 0) ||
          (scrollException === "restore" && destination === scrollY)
        ) {
          calls.push(`scroll exception ${destination}`);
          return {
            exceptionDetails: {
              text: "Uncaught",
              exception: { description: "Error: scroll failed" },
            },
          } as T;
        }
        if (failScrollRestore && expression.includes(`top: ${scrollY},`))
          throw new Error("scroll restore refused");
        scroll = Number(/top: ([\d.]+)/.exec(expression)?.[1]);
        calls.push(`scroll ${scroll}`);
        return {} as T;
      }
      if (method === "Runtime.evaluate") {
        if (expression.includes("requestAnimationFrame")) calls.push("draw");
        return (drawn ? { result: { value: true } } : {}) as T;
      }
      if (method === "Page.getLayoutMetrics") {
        if (delayedMetrics) {
          const wait = delayedMetrics;
          delayedMetrics = undefined;
          await wait();
        }
        return {
          cssContentSize: CONTENT,
          cssVisualViewport: { pageX: 0, pageY: scroll },
        } as T;
      }
      if (method === "Page.captureScreenshot") {
        calls.push("direct screenshot");
        return { data: frameOf(OWN.width, OWN.height).toString("base64") } as T;
      }
      if (method === "Emulation.setDeviceMetricsOverride") {
        if (failRestore && Number(params.height) === OWN.height) throw new Error("layout refused");
        laidOut = { width: Number(params.width), height: Number(params.height) };
        calls.push(`size ${laidOut.width}x${laidOut.height}`);
        return {} as T;
      }
      if (method === "Page.startScreencast") {
        calls.push(`stream ${params.format} ${params.maxWidth}x${params.maxHeight}`);
        streaming = String(params.format);
        const frames = streaming === "png" ? next(laidOut) : [JPEG];
        queueMicrotask(() => {
          for (const data of frames) send(data);
        });
        return {} as T;
      }
      if (method === "Page.stopScreencast") {
        if (failStop && streaming === "png") throw new Error("stop refused");
        if (delayedStop) {
          const wait = delayedStop;
          delayedStop = undefined;
          await wait();
        }
        // A frame drawn before the stop arrives ahead of its answer.
        if (streaming === "png") send(frameOf(laidOut.width, laidOut.height).toString("base64"));
        if (streaming === "jpeg") send(JPEG);
        if (streaming) calls.push("stop");
        streaming = undefined;
        return {} as T;
      }
      return {} as T;
    },
    events,
    onRefused: () => undefined,
    allow: () => false,
    grants: new AskGrants(async () => undefined),
    alive: () => true,
    url: () => "https://shop.example/",
    clipboard: {
      readText: () => "",
      keep: () => undefined,
      clear: () => undefined,
      empty: () => true,
    },
  };
  const state = protocolState(shared, OWN);
  state.watcher = (seen) => watched.push(seen);
  return {
    state,
    failStop: () => {
      failStop = true;
    },
    failRestore: () => {
      failRestore = true;
    },
    failScrollRestore: () => {
      failScrollRestore = true;
    },
    scrollException: (when: "initial" | "restore") => {
      scrollException = when;
    },
    calls,
    watched,
    scroll: () => scroll,
    frames: (make: typeof next) => {
      next = make;
    },
    delayMetrics: (wait: () => Promise<void>) => {
      delayedMetrics = wait;
    },
    captureDirect: (signal: AbortSignal) =>
      protocolCommands(shared, state).capture({ fullPage: false, signal }),
    delayStop: (wait: () => Promise<void>) => {
      delayedStop = wait;
    },
    captureWithSignal: (signal: AbortSignal) =>
      streamCapture(
        (method, params) => shared.sendTo(method, params),
        state,
        async () => null,
        { fullPage: false, requireDraw: true },
        signal,
      ),
    captureElement: (
      signal: AbortSignal,
      box: () => Promise<{ x: number; y: number; width: number; height: number }>,
    ) =>
      streamCapture(
        (method, params) => shared.sendTo(method, params),
        state,
        box,
        { fullPage: false, target: 1, requireDraw: true },
        signal,
      ),
    capture: (options: { fullPage: boolean; requireDraw?: boolean }) =>
      streamCapture(
        (method, params) => shared.sendTo(method, params),
        state,
        async () => null,
        options,
        new AbortController().signal,
      ),
  };
}

describe("a picture from the page's picture stream", () => {
  it("refuses a strict picture and does not restart viewing when stop is rejected", async () => {
    const page = engine(0, true);
    page.frames((size) => [frameOf(size.width, size.height).toString("base64")]);
    page.failStop();
    await expect(page.capture({ fullPage: false, requireDraw: true })).rejects.toThrow();
    expect(page.calls.some((call) => call.startsWith("stream jpeg"))).toBe(false);
  });

  it("does not photograph when Chrome reports a script exception scrolling to the top", async () => {
    const page = engine(120, true);
    page.frames((size) => [frameOf(size.width, size.height).toString("base64")]);
    page.scrollException("initial");
    await expect(page.capture({ fullPage: true, requireDraw: true })).rejects.toThrow(
      "could not scroll",
    );
    expect(page.calls).not.toContain("stream png 640x800");
    expect(page.calls).toContain("scroll 120");
  });

  it("does not return a strict picture when Chrome reports a scroll restoration exception", async () => {
    const page = engine(120, true);
    page.frames((size) => [frameOf(size.width, size.height).toString("base64")]);
    page.scrollException("restore");
    await expect(page.capture({ fullPage: true, requireDraw: true })).rejects.toThrow(
      "did not finish cleanup",
    );
    expect(page.calls).toContain("scroll exception 120");
    expect(page.calls.some((call) => call.startsWith("stream jpeg"))).toBe(false);
  });

  it.each(["initial", "restore"] as const)(
    "keeps ordinary screenshots unchanged when %s scroll reports a script exception",
    async (when) => {
      const page = engine(120, true);
      page.frames((size) => [frameOf(size.width, size.height).toString("base64")]);
      page.scrollException(when);
      expect(await page.capture({ fullPage: true })).toMatchObject(CONTENT);
    },
  );

  it("refuses a strict whole-page picture when restoring scroll is rejected", async () => {
    const page = engine(120, true);
    page.frames((size) => [frameOf(size.width, size.height).toString("base64")]);
    page.failScrollRestore();
    await expect(page.capture({ fullPage: true, requireDraw: true })).rejects.toThrow();
    expect(page.calls.some((call) => call.startsWith("stream jpeg"))).toBe(false);
  });

  it("refuses a strict whole-page picture when restoring layout is rejected", async () => {
    const page = engine(0, true);
    page.frames((size) => [frameOf(size.width, size.height).toString("base64")]);
    page.failRestore();
    await expect(page.capture({ fullPage: true, requireDraw: true })).rejects.toThrow();
    expect(page.calls.some((call) => call.startsWith("stream jpeg"))).toBe(false);
  });

  it("refuses strict capture when the new document cannot confirm it has drawn", async () => {
    const page = engine(0);
    page.frames(() => [frameOf(OWN.width, OWN.height).toString("base64")]);
    await expect(page.capture({ fullPage: false, requireDraw: true })).rejects.toThrow(
      "The page did not confirm it had drawn.",
    );
    expect(page.calls).not.toContain("stream png 640x400");
  });

  it("does not start a late element picture after cancellation and permits the next picture", async () => {
    const page = engine(0, true);
    let release!: (box: { x: number; y: number; width: number; height: number }) => void;
    const delayed = new Promise<{ x: number; y: number; width: number; height: number }>(
      (resolve) => {
        release = resolve;
      },
    );
    const controller = new AbortController();
    const pending = page.captureElement(controller.signal, () => delayed);
    controller.abort();
    release({ x: 0, y: 0, width: 10, height: 10 });
    await expect(pending).rejects.toThrow("The screenshot was cancelled.");
    expect(page.calls).not.toContain("stream png 640x400");
    expect(page.calls).not.toContain("draw");
    const picture = frameOf(OWN.width, OWN.height);
    page.frames(() => [picture.toString("base64")]);
    expect((await page.capture({ fullPage: false }))?.png.equals(picture)).toBe(true);
  });

  it("does not scroll a frame whose owner arrives after cancellation", async () => {
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    const calls: string[] = [];
    let first = true;
    const send: SessionSend = async <T>(method: string): Promise<T> => {
      calls.push(method);
      if (method === "DOM.getFrameOwner") {
        if (first) {
          first = false;
          entered();
          await delayed;
        }
        return { backendNodeId: 21 } as T;
      }
      if (method === "DOM.getBoxModel")
        return { model: { content: [0, 0, 300, 0, 300, 200, 0, 200] } } as T;
      return {} as T;
    };
    const frames = new PageFrames(send, async () => undefined);
    const chain = [{ sessionId: "frame-session", frameId: "frame-1", parent: undefined, place: 1 }];
    const controller = new AbortController();
    const pending = frames.offset(chain, true, controller.signal);
    await started;
    controller.abort();
    release();
    expect(await pending).toBeNull();
    expect(calls).toEqual(["DOM.getFrameOwner"]);
    expect(await frames.offset(chain, true, new AbortController().signal)).toMatchObject({
      x: 0,
      y: 0,
    });
    expect(calls).toContain("DOM.scrollIntoViewIfNeeded");
  });

  it("does not send a direct screenshot after delayed layout metrics are cancelled", async () => {
    const page = engine(0, true);
    let entered!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    page.delayMetrics(() => {
      entered();
      return delayed;
    });
    const controller = new AbortController();
    const pending = page.captureDirect(controller.signal);
    await started;
    controller.abort();
    release();
    await expect(pending).rejects.toThrow("The screenshot was cancelled.");
    expect(page.calls).not.toContain("direct screenshot");
    expect(await page.captureDirect(new AbortController().signal)).toMatchObject(OWN);
  });

  it("does not start a PNG stream when an earlier stop answers after cancellation", async () => {
    const page = engine(0, true);
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    page.delayStop(() => {
      entered();
      return delayed;
    });
    const controller = new AbortController();
    const pending = page.captureWithSignal(controller.signal);
    await started;
    controller.abort();
    await expect(pending).rejects.toThrow("the page sent no picture");
    release();
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(page.calls).not.toContain("stream png 640x400");
    const picture = frameOf(OWN.width, OWN.height);
    page.frames(() => [picture.toString("base64")]);
    expect((await page.capture({ fullPage: false }))?.png.equals(picture)).toBe(true);
  });

  it("is the first PNG frame at the page's size, and the watcher gets only its own JPEG frames", async () => {
    const page = engine(0);
    const picture = frameOf(OWN.width, OWN.height);
    page.frames(() => [JPEG, frameOf(320, 200).toString("base64"), picture.toString("base64")]);
    const taken = await page.capture({ fullPage: false });
    expect(taken?.png.equals(picture)).toBe(true);
    expect(taken).toMatchObject(OWN);
    // The watcher's stream starts again, as JPEG at the page's own size.
    expect(page.calls.at(-1)).toBe("stream jpeg 640x400");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(page.watched.every((frame) => frame.data === JPEG)).toBe(true);
    expect(page.watched.length).toBeGreaterThan(0);
  });

  it("of a whole scrolled page starts at its top, and the page gets its own size and scroll back", async () => {
    const page = engine(300);
    const whole = frameOf(CONTENT.width, CONTENT.height);
    page.frames(() => [
      frameOf(OWN.width, OWN.height).toString("base64"),
      whole.toString("base64"),
    ]);
    const taken = await page.capture({ fullPage: true });
    expect(taken?.png.equals(whole)).toBe(true);
    // Scrolled to the top before the page takes the picture's size, so no
    // frame at that size can show the page mid-scroll.
    expect(page.calls).toEqual([
      "scroll 0",
      "size 640x800",
      "stream png 640x800",
      "stop",
      "size 640x400",
      "scroll 300",
      "stream jpeg 640x400",
    ]);
    expect(page.state.size).toEqual(OWN);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(page.watched.map((frame) => [frame.data, frame.width, frame.height])).toEqual([
      [JPEG, 640, 400],
    ]);
  });

  it("keeps a size the core asked for while a whole page was pictured", async () => {
    const page = engine(0);
    const resized = { width: 800, height: 500 };
    page.frames((size) => {
      if (size.height !== CONTENT.height) return [];
      page.state.size = resized;
      return [frameOf(CONTENT.width, CONTENT.height).toString("base64")];
    });
    await page.capture({ fullPage: true });
    expect(page.state.size).toEqual(resized);
    expect(page.calls).toContain("size 800x500");
  });
});
