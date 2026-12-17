import { once } from "node:events";
import { describe, expect, it } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import { Outbox } from "./outbox";

describe("heartbeat connection RTT (INA-59)", () => {
  it("accepts only the exact heartbeat echo on its socket", async () => {
    const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No listener address");
    const accepted = once(server, "connection");
    const peer = new WebSocket(`ws://127.0.0.1:${address.port}`, { autoPong: false });
    const [socket] = (await accepted) as [WebSocket];
    await once(peer, "open");
    let monotonic = 100;
    const out = new Outbox(socket, {
      pieceBytes: 1024,
      aheadTrips: 2,
      aheadBytes: 8192,
      monotonicNow: () => monotonic,
    });
    try {
      const piecePing = once(peer, "ping");
      out.mark();
      const [piecePayload] = (await piecePing) as [Buffer];
      const ping = once(peer, "ping");
      out.mark(true);
      const [payload] = (await ping) as [Buffer];
      const piecePong = once(socket, "pong");
      peer.pong(piecePayload);
      await piecePong;
      expect(out.heartbeatRtt()).toEqual({ status: "unknown", reason: "missing" });
      const wrong = once(socket, "pong");
      peer.pong(Buffer.from(`${payload.toString()}x`));
      await wrong;
      expect(out.heartbeatRtt()).toEqual({ status: "unknown", reason: "missing" });
      monotonic += 12;
      const matched = once(socket, "pong");
      peer.pong(payload);
      await matched;
      const reading = out.heartbeatRtt();
      expect(reading).toEqual({ status: "fresh", ms: 12, ageMs: 0 });
      monotonic += 7;
      const duplicate = once(socket, "pong");
      peer.pong(payload);
      await duplicate;
      expect(out.heartbeatRtt()).toEqual({ status: "fresh", ms: 12, ageMs: 7 });
      monotonic += 59_994;
      expect(out.heartbeatRtt()).toEqual({ status: "stale", ageMs: 60_001 });
      const closed = once(socket, "close");
      socket.terminate();
      await closed;
      expect(out.heartbeatRtt()).toBeUndefined();
    } finally {
      peer.terminate();
      socket.terminate();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
