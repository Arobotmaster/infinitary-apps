import { pageDrawn } from "../pageProtocol";
import type { ProtocolSend } from "../wheelScroll";

type Picture = { png: Uint8Array; width: number; height: number };

export async function checkCaptureDocument<T extends Picture>(
  send: ProtocolSend,
  targetId: string,
  capture: () => Promise<T | null>,
  stopped: () => boolean,
  painted: (frameId: string, loaderId: string) => Promise<boolean>,
): Promise<
  (T & { document: { targetId: string; frameId: string; loaderId: string; title: string } }) | null
> {
  const ensureRunning = () => {
    if (stopped()) throw new Error("The screenshot was cancelled.");
  };
  const frame = async () => {
    ensureRunning();
    const target = await send<{ targetInfo?: { targetId?: string } }>("Target.getTargetInfo", {
      targetId,
    });
    ensureRunning();
    if (target.targetInfo?.targetId !== targetId)
      throw new Error("The screenshot target is no longer available.");
    const result = await send<{ frameTree?: { frame?: { id?: string; loaderId?: string } } }>(
      "Page.getFrameTree",
    );
    ensureRunning();
    const current = result.frameTree?.frame;
    if (!current?.id || !current.loaderId)
      throw new Error("The current document generation is unavailable.");
    return { frameId: current.id, loaderId: current.loaderId };
  };
  const before = await frame();
  if (!(await pageDrawn(send)))
    throw new Error("The current document did not confirm it had drawn.");
  ensureRunning();
  if (!(await painted(before.frameId, before.loaderId)))
    throw new Error("Chrome did not report painting the current document.");
  ensureRunning();
  const picture = await capture();
  ensureRunning();
  if (!picture) return null;
  const titleResult = await send<{ result?: { value?: unknown } }>("Runtime.evaluate", {
    expression: "document.title",
    returnByValue: true,
  });
  ensureRunning();
  const title = typeof titleResult.result?.value === "string" ? titleResult.result.value : "";
  const after = await frame();
  if (stopped() || before.frameId !== after.frameId || before.loaderId !== after.loaderId)
    throw new Error("The document changed during the screenshot.");
  return { ...picture, document: { targetId, ...before, title } };
}
