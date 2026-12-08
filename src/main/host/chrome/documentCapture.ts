import { pageDrawn } from "../pageProtocol";
import type { ProtocolSend } from "../wheelScroll";

type Picture = { png: Uint8Array; width: number; height: number };

export async function checkCaptureDocument<T extends Picture>(
  send: ProtocolSend,
  targetId: string,
  capture: () => Promise<T | null>,
  stopped: () => boolean,
): Promise<(T & { document: { targetId: string; frameId: string; loaderId: string } }) | null> {
  const frame = async () => {
    const target = await send<{ targetInfo?: { targetId?: string } }>("Target.getTargetInfo", {
      targetId,
    });
    if (target.targetInfo?.targetId !== targetId)
      throw new Error("The screenshot target is no longer available.");
    const result = await send<{ frameTree?: { frame?: { id?: string; loaderId?: string } } }>(
      "Page.getFrameTree",
    );
    const current = result.frameTree?.frame;
    if (!current?.id || !current.loaderId)
      throw new Error("The current document generation is unavailable.");
    return { frameId: current.id, loaderId: current.loaderId };
  };
  const before = await frame();
  if (!(await pageDrawn(send)))
    throw new Error("The current document did not confirm it had drawn.");
  const picture = await capture();
  if (!picture) return null;
  const after = await frame();
  if (stopped() || before.frameId !== after.frameId || before.loaderId !== after.loaderId)
    throw new Error("The document changed during the screenshot.");
  return { ...picture, document: { targetId, ...before } };
}
