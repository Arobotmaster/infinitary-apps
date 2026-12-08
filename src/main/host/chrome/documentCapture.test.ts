import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { ProtocolSend } from "../wheelScroll";
import { checkCaptureDocument as checked, waitForCaptureCleanup } from "./documentCapture";

const checkCaptureDocument = (
  send: ProtocolSend,
  targetId: string,
  capture: () => Promise<typeof picture | null>,
  stopped: () => boolean,
) => checked(send, targetId, capture, stopped, async () => true);

const png = readFileSync("packaging/app-store/pictures/ipad-close.png");
const picture = { png, width: 2752, height: 2064 };

function protocol(loaders: string[], drawn = true): ProtocolSend {
  let position = 0;
  return async <T>(method: string, params?: Record<string, unknown>) => {
    if (method === "Target.getTargetInfo") return { targetInfo: { targetId: "TARGET1" } } as T;
    if (method === "Page.getFrameTree") {
      const loaderId = loaders[Math.min(position++, loaders.length - 1)];
      return { frameTree: { frame: { id: "AABBCCDD", loaderId } } } as T;
    }
    if (method === "Runtime.evaluate")
      return { result: { value: params?.expression === "document.title" ? "" : drawn } } as T;
    throw new Error(`Unexpected CDP method ${method}`);
  };
}

describe("INA-32 best-effort document attribution", () => {
  it("returns the captured PNG with the checked target and document generation", async () => {
    const result = await checkCaptureDocument(
      protocol(["11223344"]),
      "TARGET1",
      async () => picture,
      () => false,
    );
    expect(result).toEqual({
      ...picture,
      document: { targetId: "TARGET1", frameId: "AABBCCDD", loaderId: "11223344", title: "" },
    });
  });
  it("refuses a document that changes while the screenshot is taken", async () => {
    await expect(
      checkCaptureDocument(
        protocol(["11223344", "55667788"]),
        "TARGET1",
        async () => picture,
        () => false,
      ),
    ).rejects.toThrow("The document changed during the screenshot.");
  });
  it("does not take a picture if the document cannot confirm drawing", async () => {
    let captured = false;
    await expect(
      checkCaptureDocument(
        protocol(["11223344"], false),
        "TARGET1",
        async () => {
          captured = true;
          return picture;
        },
        () => false,
      ),
    ).rejects.toThrow("The current document did not confirm it had drawn.");
    expect(captured).toBe(false);
  });
  it("refuses a callback without Chrome's paint event for this loader", async () => {
    let captured = false;
    await expect(
      checked(
        protocol(["11223344"]),
        "TARGET1",
        async () => {
          captured = true;
          return picture;
        },
        () => false,
        async () => false,
      ),
    ).rejects.toThrow("Chrome did not report painting the current document.");
    expect(captured).toBe(false);
  });
  it("does not capture when the document query completes after cancellation", async () => {
    let release!: (value: unknown) => void;
    const delayed = new Promise((resolve) => {
      release = resolve;
    });
    const base = protocol(["11223344"]);
    const send: ProtocolSend = async <T>(method: string, params?: Record<string, unknown>) =>
      method === "Page.getFrameTree" ? ((await delayed) as T) : base<T>(method, params);
    let stopped = false;
    let captured = false;
    const pending = checked(
      send,
      "TARGET1",
      async () => {
        captured = true;
        return picture;
      },
      () => stopped,
      async () => true,
    );
    await Promise.resolve();
    stopped = true;
    release({ frameTree: { frame: { id: "AABBCCDD", loaderId: "11223344" } } });
    const error = await pending.catch((caught: unknown) => caught);
    expect(captured).toBe(false);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("The screenshot was cancelled.");
    expect(
      (
        await checkCaptureDocument(
          protocol(["11223344"]),
          "TARGET1",
          async () => picture,
          () => false,
        )
      )?.document.loaderId,
    ).toBe("11223344");
  });
  it("releases a cancelled read even if Chrome never answers it", async () => {
    const base = protocol(["11223344"]);
    let entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const send: ProtocolSend = <T>(method: string, params?: Record<string, unknown>) => {
      if (method === "Page.getFrameTree") {
        entered();
        return new Promise<T>(() => {});
      }
      return base<T>(method, params);
    };
    const controller = new AbortController();
    const pending = checked(
      send,
      "TARGET1",
      async () => picture,
      () => controller.signal.aborted,
      async () => true,
      controller.signal,
    );
    await started;
    let settled = false;
    void pending.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    controller.abort();
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(settled).toBe(true);
    await expect(pending).rejects.toThrow("The screenshot was cancelled.");
    expect(
      (
        await checkCaptureDocument(
          protocol(["11223344"]),
          "TARGET1",
          async () => picture,
          () => false,
        )
      )?.document.loaderId,
    ).toBe("11223344");
  });
  it("closes a page when a previous screenshot never finishes cleanup", async () => {
    vi.useFakeTimers();
    try {
      const close = vi.fn();
      const pending = waitForCaptureCleanup(new Promise<void>(() => {}), 4500, close);
      const result = pending.catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(4500);
      expect(((await result) as Error).message).toBe(
        "The previous screenshot did not finish cleanup; reopen the browser.",
      );
      expect(close).toHaveBeenCalledTimes(1);
      await expect(waitForCaptureCleanup(Promise.resolve(), 4500, close)).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
  it("refuses a screenshot if the target changes after capture", async () => {
    const base = protocol(["11223344"]);
    let checks = 0;
    const send: ProtocolSend = async <T>(method: string, params?: Record<string, unknown>) => {
      if (method === "Target.getTargetInfo" && ++checks === 2)
        return { targetInfo: { targetId: "TARGET2" } } as T;
      return base<T>(method, params);
    };
    await expect(
      checkCaptureDocument(
        send,
        "TARGET1",
        async () => picture,
        () => false,
      ),
    ).rejects.toThrow("The screenshot target is no longer available.");
  });
  it("refuses a screenshot when the top-level loader is unavailable", async () => {
    await expect(
      checkCaptureDocument(
        protocol([""]),
        "TARGET1",
        async () => picture,
        () => false,
      ),
    ).rejects.toThrow("The current document generation is unavailable.");
  });
  it("checks all combinations of target, frame, loader, drawing and stopped state", async () => {
    for (let bits = 0; bits < 32; bits++) {
      const targetChanged = Boolean(bits & 1);
      const frameChanged = Boolean(bits & 2);
      const loaderChanged = Boolean(bits & 4);
      const drawn = !(bits & 8);
      const stopped = Boolean(bits & 16);
      let targetChecks = 0;
      let frameChecks = 0;
      const send: ProtocolSend = async <T>(method: string) => {
        if (method === "Target.getTargetInfo") {
          const changed = targetChecks++ > 0 && targetChanged;
          return { targetInfo: { targetId: changed ? "TARGET2" : "TARGET1" } } as T;
        }
        if (method === "Page.getFrameTree") {
          const after = frameChecks++ > 0;
          return {
            frameTree: {
              frame: {
                id: after && frameChanged ? "EEFF0011" : "AABBCCDD",
                loaderId: after && loaderChanged ? "55667788" : "11223344",
              },
            },
          } as T;
        }
        if (method === "Runtime.evaluate") return { result: { value: drawn } } as T;
        throw new Error(`Unexpected CDP method ${method}`);
      };
      const capture = checkCaptureDocument(
        send,
        "TARGET1",
        async () => picture,
        () => stopped,
      );
      if (bits === 0) expect((await capture)?.document.loaderId).toBe("11223344");
      else await expect(capture, `case ${bits}`).rejects.toThrow();
    }
  });
  it("refuses a screenshot when the page has stopped", async () => {
    await expect(
      checkCaptureDocument(
        protocol(["11223344"]),
        "TARGET1",
        async () => picture,
        () => true,
      ),
    ).rejects.toThrow("The screenshot was cancelled.");
  });
});
