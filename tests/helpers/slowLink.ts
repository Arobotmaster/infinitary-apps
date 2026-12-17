import { once } from "node:events";
import { createServer as createPlainServer, connect as plainConnect, type Socket } from "node:net";

/**
 * A link from a device to the home that carries the home's bytes down at
 * `bytesPerSec` and the device's up at once. It reads what the home writes as
 * fast as it comes, as a slow mobile link's carrier does, so the home's
 * writes wait here rather than in its own socket (docs/connection.md,
 * "Pacing and liveness"). `slowTo` changes the rate of a link in use; at 0
 * the bytes it holds stop, and neither end hears the link is gone.
 */
export async function slowLink(home: string, bytesPerSec: number) {
  const [host, port] = home.split(":");
  const ends = new Set<() => void>();
  let rate = bytesPerSec;
  const server = createPlainServer((device: Socket) => {
    const upstream = plainConnect({ host, port: Number(port) });
    const held: Buffer[] = [];
    device.pipe(upstream);
    upstream.on("data", (chunk: Buffer) => held.push(chunk));
    const step = 20;
    const tick = setInterval(() => {
      let budget = Math.ceil((rate * step) / 1000);
      while (budget > 0 && held.length) {
        const chunk = held[0] as Buffer;
        const part = chunk.subarray(0, budget);
        device.write(part);
        budget -= part.length;
        if (part.length === chunk.length) held.shift();
        else held[0] = chunk.subarray(part.length);
      }
    }, step);
    const end = () => {
      clearInterval(tick);
      device.destroy();
      upstream.destroy();
      ends.delete(end);
    };
    ends.add(end);
    for (const socket of [device, upstream]) {
      socket.on("close", end);
      socket.on("error", end);
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("The slow link did not listen");
  const at = `127.0.0.1:${address.port}`;
  return {
    at,
    dial: { target: { address: at }, relay: null },
    slowTo: (next: number) => {
      rate = next;
    },
    close: async () => {
      for (const end of [...ends]) end();
      server.close();
      await once(server, "close");
    },
  };
}
