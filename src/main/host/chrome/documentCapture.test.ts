import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { ProtocolSend } from "../wheelScroll";
import { checkCaptureDocument } from "./documentCapture";

const png = readFileSync("packaging/app-store/pictures/ipad-close.png");
const picture = { png, width: 2752, height: 2064 };

function protocol(loaders: string[], drawn = true): ProtocolSend {
  let position = 0;
  return async <T>(method: string) => {
    if (method === "Target.getTargetInfo") return { targetInfo: { targetId: "TARGET1" } } as T;
    if (method === "Page.getFrameTree") {
      const loaderId = loaders[Math.min(position++, loaders.length - 1)];
      return { frameTree: { frame: { id: "AABBCCDD", loaderId } } } as T;
    }
    if (method === "Runtime.evaluate") return { result: { value: drawn } } as T;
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
      document: { targetId: "TARGET1", frameId: "AABBCCDD", loaderId: "11223344" },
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
    ).rejects.toThrow("The document changed during the screenshot.");
  });
});
