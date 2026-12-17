import { createDecipheriv, createHmac } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { connect as plainConnect } from "node:net";
import { join } from "node:path";
import { Duplex } from "node:stream";
import { connect as tlsConnect } from "node:tls";
import { CONNECTION_PATH, LOCAL_DOOR_FILES, LOCAL_DOOR_KEY_HEADER } from "@shared/connection";
import type { DeviceGrant } from "@shared/devices";
import { CORE_INVOKE_CHANNELS, invokeContract, PROTOCOL_VERSION } from "@shared/ipc";
import { describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { answersAt, changed, home, postPair } from "../../../tests/helpers/connectionHome";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { homeSocketUrl, pinnedSocket } from "../devices/dial";
import type { ViewDeviceContact } from "./connection";
import { dialLocalDoor, localDoorRunOf, readLocalDoor } from "./localDoor";

/**
 * Opens a socket to the local door read from `dir`, as `dialLocalDoor` does,
 * with the key, an Origin or the path changed for a refusal test.
 */
async function doorSocket(
  dir: string,
  tamper: { key?: string | null; origin?: string; path?: string } = {},
): Promise<WebSocket> {
  const door = readLocalDoor(dir);
  if (!door) throw new Error("no local door");
  const socket = await pinnedSocket({ address: door.address }, door.pin, null, { relay: null });
  const key = tamper.key === undefined ? door.key : tamper.key;
  return new WebSocket(homeSocketUrl(door.address, tamper.path ?? CONNECTION_PATH), {
    createConnection: () => socket,
    ...(tamper.origin ? { origin: tamper.origin } : {}),
    ...(key === null ? {} : { headers: { [LOCAL_DOOR_KEY_HEADER]: key } }),
  });
}

/**
 * TLS 1.3 HKDF-Expand-Label (RFC 8446 §7.1) for a single-block SHA-256 key or IV.
 */
function tls13ExpandLabel(secret: Buffer, label: string, length: number): Buffer {
  const full = Buffer.from(`tls13 ${label}`);
  const info = Buffer.from([length >> 8, length & 0xff, full.length, ...full, 0, 1]);
  return createHmac("sha256", secret).update(info).digest().subarray(0, length);
}

/**
 * Completes a TLS 1.3 handshake against `host:port` and returns the RFC 8446
 * handshake message types from the server's encrypted flight (e.g. 13 = CertificateRequest).
 */
async function serverHandshakeMessageTypes(host: string, port: number): Promise<number[]> {
  const raw = plainConnect(port, host);
  const serverChunks: Buffer[] = [];
  const tap = new Duplex({
    read() {},
    write(chunk, _encoding, callback) {
      raw.write(chunk, callback);
    },
    final(callback) {
      raw.end(callback);
    },
  });
  raw.on("data", (chunk: Buffer) => {
    serverChunks.push(chunk);
    tap.push(chunk);
  });
  raw.on("end", () => tap.push(null));
  raw.on("error", (error) => tap.destroy(error));

  let serverHandshakeSecret: Buffer | null = null;
  const socket = tlsConnect({
    socket: tap,
    rejectUnauthorized: false,
    minVersion: "TLSv1.3",
    ciphers: "TLS_AES_128_GCM_SHA256",
  });
  socket.on("keylog", (line) => {
    const [label, , hex] = line.toString("utf8").trim().split(" ");
    if (label === "SERVER_HANDSHAKE_TRAFFIC_SECRET" && hex)
      serverHandshakeSecret = Buffer.from(hex, "hex");
  });
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once("secureConnect", resolve);
      socket.once("error", reject);
    });
  } finally {
    socket.destroy();
    raw.destroy();
  }
  if (!serverHandshakeSecret) throw new Error("missing SERVER_HANDSHAKE_TRAFFIC_SECRET");

  const key = tls13ExpandLabel(serverHandshakeSecret, "key", 16);
  const iv = tls13ExpandLabel(serverHandshakeSecret, "iv", 12);
  const wire = Buffer.concat(serverChunks);
  const handshakeBytes: Buffer[] = [];
  let seq = 0;
  for (let offset = 0; offset + 5 <= wire.length; ) {
    const recordType = wire[offset];
    const length = wire.readUInt16BE(offset + 3);
    if (offset + 5 + length > wire.length) break;
    const header = wire.subarray(offset, offset + 5);
    const body = wire.subarray(offset + 5, offset + 5 + length);
    offset += 5 + length;
    if (recordType !== 0x17) continue;
    const nonce = Buffer.from(iv);
    nonce.writeUInt8(nonce.readUInt8(11) ^ seq, 11);
    seq += 1;
    const decipher = createDecipheriv("aes-128-gcm", key, nonce);
    decipher.setAAD(header);
    decipher.setAuthTag(body.subarray(body.length - 16));
    const plain = Buffer.concat([
      decipher.update(body.subarray(0, body.length - 16)),
      decipher.final(),
    ]);
    let end = plain.length - 1;
    while (end > 0 && plain[end] === 0) end -= 1;
    if (plain[end] === 0x16) {
      handshakeBytes.push(plain.subarray(0, end));
      // Stop once server Finished (20) has arrived so any later app-traffic record is ignored.
      const combined = Buffer.concat(handshakeBytes);
      let cursor = 0;
      const types: number[] = [];
      while (cursor + 4 <= combined.length) {
        const type = combined.readUInt8(cursor);
        const size = combined.readUIntBE(cursor + 1, 3);
        if (cursor + 4 + size > combined.length) break;
        types.push(type);
        cursor += 4 + size;
      }
      if (types.includes(20)) return types;
    }
  }
  throw new Error("server Finished message not observed");
}

/** A client of the local door, which holds no grant: the grant here only satisfies the helper. */
const LOCAL_GRANT = {} as DeviceGrant;

// INF-1352's plan (local_path=real-connection, local_proof=folder-key): the window on the first
// mate's own computer, and any second local client, reach it over the connection through a
// loopback door its key admits, with no pairing and no row on the list of devices.
describe("the local door", () => {
  async function withDoor() {
    const door = join(scratchDir("infinitary-local-door-"), "local-door");
    const at = await home({ localDoor: door });
    await at.connection.settled();
    const local = () => connectClient(LOCAL_GRANT, { open: () => dialLocalDoor(door), as: "view" });
    return { ...at, door, local };
  }

  // The review of INF-5409: the window beside a command knows which run admitted it, so a welcome
  // from a run that is being replaced is never taken for the run started again
  // (docs/connection.md, "The local door"; docs/view.md, "Joining").
  it("names the run that opened it, and a socket dialed through it reached that run", async () => {
    const door = join(scratchDir("infinitary-local-door-"), "local-door");
    const run = { pid: 4242, startedAt: "2026-11-20T08:00:00.000Z" };
    const at = await home({ localDoor: door, localDoorRun: run });
    await at.connection.settled();
    expect(statSync(join(door, LOCAL_DOOR_FILES.run)).mode & 0o777).toBe(0o600);
    expect(readLocalDoor(door)?.run).toEqual(run);
    const socket = await dialLocalDoor(door);
    expect(localDoorRunOf(socket)).toEqual(run);
    // A socket it did not dial reached no run it knows.
    const other = await doorSocket(door);
    expect(localDoorRunOf(other)).toBeNull();
    for (const each of [socket, other]) {
      if (each.readyState !== WebSocket.OPEN)
        await new Promise((resolve) => each.once("open", resolve));
      each.close();
    }
  });

  it("opens with nothing paired, in a folder and files only this account can read", async () => {
    const at = await withDoor();
    expect(at.connection.listening()).toEqual([]);
    expect(await answersAt(at.port)).toBe(false);
    const address = at.connection.localDoor();
    expect(address).toMatch(/^127\.0\.0\.1:\d+$/);
    expect(statSync(at.door).mode & 0o777).toBe(0o700);
    for (const name of [LOCAL_DOOR_FILES.address, LOCAL_DOOR_FILES.pin, LOCAL_DOOR_FILES.key])
      expect(statSync(join(at.door, name)).mode & 0o777).toBe(0o600);
    // A connection no command runs names no run.
    expect(existsSync(join(at.door, LOCAL_DOOR_FILES.run))).toBe(false);
    expect(readLocalDoor(at.door)?.run).toBeNull();
    expect(readLocalDoor(at.door)?.address).toBe(address);
    // phase0-guardrails' "accepts no device while nothing is paired": the door has a key of its
    // own, so pairing still writes nothing, not even the home's key, until the first link.
    const client = await at.local();
    expect(existsSync(at.devicesDir)).toBe(false);
    expect(readLocalDoor(at.door)?.pin).not.toBe(at.pairing.identity().pin);
    await client.close();

    await at.connection.close();
    expect(existsSync(at.door)).toBe(false);
  });

  it("admits its key as the captain, with no device row, and refuses a computer's work", async () => {
    const at = await withDoor();
    const heard: ViewDeviceContact[] = [];
    at.connection.onViewDevice((contact) => heard.push(contact));
    const client = await at.local();
    expect(client.welcome.protocolVersion).toBe(PROTOCOL_VERSION);

    // What stays on this computer, Secrets included, is the window's to ask, as the captain himself.
    const stays = CORE_INVOKE_CHANNELS.find((channel) => invokeContract[channel].reach === "home");
    expect(stays).toBeDefined();
    if (!stays) return;
    await expect(client.invoke(stays, [{}])).rejects.toThrow("malformed request");
    expect(at.asked).toEqual([{ channel: stays, args: [{}], actor: { kind: "captain" } }]);
    await expect(client.invoke("inf:work:progress", [{}])).rejects.toThrow(
      "asked only by a computer that runs work",
    );
    expect(at.asked).toHaveLength(1);

    expect(at.pairing.list()).toEqual([]);
    expect(heard).toEqual([]);
    expect(at.connection.runningVersions()).toEqual([]);
    await client.close();
    expect(heard).toEqual([]);
  });

  it("admits a second local client with the same key, and both hear every push", async () => {
    const at = await withDoor();
    const window = await at.local();
    const command = await at.local();
    changed(at.events);
    const [toWindow, toCommand] = await Promise.all(
      [window, command].map((client) =>
        client.push((push) => push.channel === "inf:models:changed"),
      ),
    );
    // One push reaches both, under the same number.
    expect(toCommand).toEqual(toWindow);
    await window.close();
    await command.close();
  });

  it("refuses before any frame a wrong or missing key, a browser, another path, and plain requests", async () => {
    const at = await withDoor();
    const refused = (tamper: Parameters<typeof doorSocket>[1]) =>
      connectClient(LOCAL_GRANT, { open: () => doorSocket(at.door, tamper) }).then(
        () => "accepted",
        (error: Error) => error.message,
      );
    expect(await refused({ key: null })).toBe("refused: 401");
    expect(await refused({ key: "0".repeat(64) })).toBe("refused: 401");
    expect(await refused({ origin: "https://example.com" })).toBe("refused: 403");
    expect(await refused({ path: "/elsewhere" })).toBe("refused: 404");
    expect(await refused({})).toBe("accepted");
    expect(at.asked).toEqual([]);
  });

  it("answers no pairing on the door, and a key from an earlier door no longer opens it", async () => {
    const door = join(scratchDir("infinitary-local-door-"), "local-door");
    const first = await home({ localDoor: door });
    await first.connection.settled();
    const earlier = readLocalDoor(door);
    const address = first.connection.localDoor();
    if (!earlier || !address) throw new Error("no local door");
    const paired = await postPair(address, earlier.pin, { body: "{}" });
    expect(paired.status).toBe(404);
    await first.connection.close();

    const second = await home({ localDoor: door });
    await second.connection.settled();
    expect(readLocalDoor(door)?.key).not.toBe(earlier.key);
    const stale = await connectClient(LOCAL_GRANT, {
      open: () => doorSocket(door, { key: earlier.key }),
    }).then(
      () => "accepted",
      (error: Error) => error.message,
    );
    expect(stale).toBe("refused: 401");
  });

  // The full journey suite's update-channels journey: a first mate standing in a newer contract
  // still takes changes from its own window, which is the same build on the same computer.
  it("lets a local client change things whatever contract the first mate says it is on", async () => {
    const door = join(scratchDir("infinitary-local-door-"), "local-door");
    const newerMajor = Number(PROTOCOL_VERSION.split(".")[0]) + 5;
    const at = await home({
      localDoor: door,
      protocolVersion: `${newerMajor}.0.0`,
      viewFloor: newerMajor,
    });
    await at.connection.settled();
    const client = await connectClient(LOCAL_GRANT, { open: () => dialLocalDoor(door) });
    expect(client.welcome.access).toBe("full");
    await expect(client.invoke("inf:cards:act", ["card-1"])).rejects.toThrow("malformed request");
    expect(at.asked.map((ask) => ask.channel)).toEqual(["inf:cards:act"]);
    await client.close();
  });

  // The captain's answer to INF-1359's measurement review: "keep the record of recent updates
  // small when nothing is paired". With nothing paired the journal numbers pushes and keeps none.
  it("keeps no pushes while nothing is paired, and keeps them again once something is", async () => {
    const at = await withDoor();
    const first = await at.local();
    changed(at.events);
    await first.push(() => true);
    const caughtUp = first.cursor();
    await first.close();

    // Missed nothing: there is nothing to replay, and none is needed.
    const same = await connectClient(LOCAL_GRANT, {
      open: () => dialLocalDoor(at.door),
      as: "view",
      cursor: caughtUp,
    });
    expect(same.welcome.catchUp).toBe("replay");
    await same.close();

    // Missed a push while nothing was paired: none was kept, so it reads everything again.
    changed(at.events);
    const missed = await connectClient(LOCAL_GRANT, {
      open: () => dialLocalDoor(at.door),
      as: "view",
      cursor: caughtUp,
    });
    expect(missed.welcome.catchUp).toBe("reload");
    expect(missed.pushes).toEqual([]);
    const cursor = missed.cursor();
    await missed.close();

    // Once a device is paired, a push the local client missed is kept and replayed.
    await at.join();
    changed(at.events);
    const back = await connectClient(LOCAL_GRANT, {
      open: () => dialLocalDoor(at.door),
      as: "view",
      cursor,
    });
    expect(back.welcome.catchUp).toBe("replay");
    expect(back.pushes.map((push) => [push.seq, push.channel])).toEqual([
      [cursor.seq + 1, "inf:models:changed"],
    ]);
    await back.close();
  });

  // docs/connection.md ("The local door", "Its listener"): the local door admits by its door key
  // alone and asks for no client certificate, avoiding LibreSSL 3.3.6 (`/usr/bin/curl` on macOS)
  // aborting TLS 1.3 when OpenSSL's CertificateRequest lists >32 signature algorithms.
  it("requests no client certificate on the local door while keeping mTLS for paired devices", async () => {
    const at = await withDoor();
    const doorAddress = at.connection.localDoor();
    expect(doorAddress).not.toBeNull();
    if (!doorAddress) return;
    const [doorHost = "", doorPort] = doorAddress.split(":");
    const doorTypes = await serverHandshakeMessageTypes(doorHost, Number(doorPort));
    // RFC 8446 §4: 8=EncryptedExtensions, 11=Certificate, 13=CertificateRequest, 15=CertificateVerify, 20=Finished.
    expect(doorTypes).toEqual([8, 11, 15, 20]);
    expect(doorTypes).not.toContain(13);

    // Paired-device listeners still request a client certificate for mTLS admission.
    at.link();
    await at.connection.settled();
    const deviceTypes = await serverHandshakeMessageTypes("127.0.0.1", at.port);
    expect(deviceTypes).toContain(13);
  });

  it("keeps its clients while devices start and stop being listened for", async () => {
    const at = await withDoor();
    const client = await at.local();
    const grant = await at.join();
    expect(at.connection.listening()).toEqual([`127.0.0.1:${at.port}`]);
    at.pairing.remove(grant.deviceId);
    await expect.poll(() => at.connection.listening()).toEqual([]);
    changed(at.events);
    await client.push((push) => push.channel === "inf:models:changed");
    expect(at.connection.localDoor()).not.toBeNull();
    await client.close();
  });
});

/**
 * INF-10846's approved plan: only the person at this computer answers its
 * yes. A program the crew started can reach the local door with its key, so
 * the door reads who holds the other end before an answer or an end reaches
 * the yes, and refuses the crew's and one it could not read. The reading of
 * who asked is a stand-in; the door, its socket and its ports are real.
 */
describe("the local door's yes at this computer", () => {
  async function withCaller(crew: string | undefined) {
    const door = join(scratchDir("infinitary-local-door-"), "local-door");
    const seen: { clientPort: number; serverPort: number }[] = [];
    const at = await home({
      localDoor: door,
      crewAtDoor: async (ends) => {
        seen.push(ends);
        return crew;
      },
    });
    await at.connection.settled();
    const local = await connectClient(LOCAL_GRANT, { open: () => dialLocalDoor(door), as: "view" });
    return { ...at, local, seen };
  }

  it("refuses an answer from a program the crew started, before it reaches the yes", async () => {
    const at = await withCaller("A program Infinitary started asked.");
    await expect(
      at.local.invoke("inf:local-yes:answer", ["0b5d1c38-7a0e-4e8b-9f61-2a3c4d5e6f70", "allow"]),
    ).rejects.toThrow("A program Infinitary started asked.");
    await expect(at.local.invoke("inf:local-yes:end", [])).rejects.toThrow(
      "A program Infinitary started asked.",
    );
    expect(at.asked.map((each) => each.channel)).not.toContain("inf:local-yes:answer");
    expect(at.asked.map((each) => each.channel)).not.toContain("inf:local-yes:end");
    expect(at.seen).toHaveLength(2);
    // It read the socket's own two loopback ports, which name the program at the other end.
    expect(at.seen[0]?.clientPort).toBeGreaterThan(0);
    expect(at.seen[0]?.serverPort).toBeGreaterThan(0);
  });

  it("passes the person's own answer on, and reads nothing for a channel that is not theirs", async () => {
    const at = await withCaller(undefined);
    await at.local
      .invoke("inf:local-yes:answer", ["0b5d1c38-7a0e-4e8b-9f61-2a3c4d5e6f70", "allow"])
      .catch(() => undefined);
    expect(at.asked.map((each) => each.channel)).toContain("inf:local-yes:answer");
    await at.local.invoke("inf:local-yes:get", []).catch(() => undefined);
    expect(at.seen).toHaveLength(1);
  });
});
