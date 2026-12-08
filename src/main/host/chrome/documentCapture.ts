import { pageDrawn } from "../pageProtocol";
import type { ProtocolSend } from "../wheelScroll";

export function captureCleanupError(): Error {
  return new Error("The previous screenshot did not finish cleanup; reopen the browser.");
}

type Picture = { png: Uint8Array; width: number; height: number };

export async function waitForCaptureCleanup(
  previous: Promise<void>,
  limit: number,
  close: () => void,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const cleared = await Promise.race([
      previous.then(() => true),
      new Promise<false>((resolve) => {
        timer = setTimeout(() => resolve(false), limit);
      }),
    ]);
    if (!cleared) {
      close();
      throw captureCleanupError();
    }
  } finally {
    clearTimeout(timer);
  }
}

export async function checkCaptureDocument<T extends Picture>(
  send: ProtocolSend,
  targetId: string,
  capture: () => Promise<T | null>,
  stopped: () => boolean,
  painted: (frameId: string, loaderId: string) => Promise<boolean>,
  signal?: AbortSignal,
): Promise<
  (T & { document: { targetId: string; frameId: string; loaderId: string; title: string } }) | null
> {
  const ensureRunning = () => {
    if (stopped()) throw new Error("The screenshot was cancelled.");
  };
  const read: ProtocolSend = signal
    ? <T>(method: string, params?: Record<string, unknown>) =>
        new Promise<T>((resolve, reject) => {
          if (signal.aborted) {
            reject(new Error("The screenshot was cancelled."));
            return;
          }
          const abort = () => reject(new Error("The screenshot was cancelled."));
          signal.addEventListener("abort", abort, { once: true });
          void send<T>(method, params)
            .then(resolve, reject)
            .finally(() => signal.removeEventListener("abort", abort));
        })
    : send;
  const frame = async () => {
    ensureRunning();
    const target = await read<{ targetInfo?: { targetId?: string } }>("Target.getTargetInfo", {
      targetId,
    });
    ensureRunning();
    if (target.targetInfo?.targetId !== targetId)
      throw new Error("The screenshot target is no longer available.");
    const result = await read<{ frameTree?: { frame?: { id?: string; loaderId?: string } } }>(
      "Page.getFrameTree",
    );
    ensureRunning();
    const current = result.frameTree?.frame;
    if (!current?.id || !current.loaderId)
      throw new Error("The current document generation is unavailable.");
    return { frameId: current.id, loaderId: current.loaderId };
  };
  const before = await frame();
  if (!(await pageDrawn(read)))
    throw new Error("The current document did not confirm it had drawn.");
  ensureRunning();
  if (!(await painted(before.frameId, before.loaderId)))
    throw new Error("Chrome did not report painting the current document.");
  ensureRunning();
  const picture = await capture();
  ensureRunning();
  if (!picture) return null;
  const titleResult = await read<{ result?: { value?: unknown } }>("Runtime.evaluate", {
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
