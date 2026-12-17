import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { parsePairingLink, splitDialAddress } from "@shared/devices";
import {
  controllerSaysSchema,
  readSshMessage,
  SSH_MESSAGE_VERSION,
  sshMessageLine,
} from "@shared/sshConnection";
import { describe, expect, it, vi } from "vitest";
import { BUILDER, helperHomeFixture, join_, person } from "../../../tests/helpers/helperHome";
import { scratchDir, socketScratchDir } from "../../../tests/helpers/scratchDirs";
import { forwardSocket, type SocketForward } from "../../../tests/helpers/socketForward";
import type { WorkDeviceContact } from "../connection/connection";
import { claimLink } from "../devices/dial";
import { JoinedHome } from "../devices/joinedHome";
import { type BackgroundContext, separateMac, serviceLabel } from "./background";
import { connectFromHome } from "./connect";
import { updateFromHome } from "./fromHome";
import { joinHome } from "./join";
import { HomeRoute, ROUTE_LEASE_MS } from "./route";
import { startHelper } from "./run";

const { home, runs, forwards } = helperHomeFixture();

describe("a home that reaches this computer through its own SSH connection", () => {
  /** The far end of the home's SSH connection on this Mac: a private socket carried to the home. */
  async function forward(at: string): Promise<SocketForward> {
    const made = await forwardSocket(splitDialAddress(at)?.port ?? 0);
    forwards.push(made);
    return made;
  }

  it("dials only the route its connection keeps now, follows a new one, and is out of reach without one", async () => {
    const at = await home();
    const first = await forward(at.at);
    const { link } = at.pairing.invite(
      { kind: "work" },
      { remoteLogin: "builder@mini.local", via: "ssh", locality: "elsewhere" },
    );
    await at.connection().settled();
    const grant = await claimLink(
      link,
      { kind: "work", name: "Mac mini", user: BUILDER },
      { target: { socket: first.socket } },
    );
    const dataDir = scratchDir("infinitary-helper-");
    new JoinedHome(dataDir).join(grant, Date.now());
    let now = Date.now();
    const started = startHelper({
      dataDir,
      say: () => {},
      retryMs: [20],
      now: () => now,
    });
    if (!started.ok) throw new Error(started.reason);
    runs.push(started.run);
    const { run } = started;

    // No route yet: out of reach, and nothing is dialed - not even the
    // home's loopback, where the grant says the home is and where it answers.
    await expect.poll(() => run.state().contact).toBe("lost");
    expect(first.carried()).toBe(1);

    // The home's connection publishes its route: in reach through it.
    const route = new HomeRoute(dataDir, () => now);
    const one = route.begin();
    route.publish(one, { socket: first.socket, homeKey: grant.homeKey, deviceId: grant.deviceId });
    await expect.poll(() => run.state().contact).toBe("in-reach");
    expect(first.carried()).toBe(2);
    // A link from another home is refused while this one answers through its route.
    const other = await home();
    expect(await join_(await other.link(), dataDir, person().io)).toEqual({
      ok: false,
      reason: "joined",
    });
    expect(first.carried()).toBe(3);

    // A new connection takes the route at another socket, and the old one
    // drops: the same run follows it, never started again.
    const second = await forward(at.at);
    const two = route.begin();
    route.publish(two, { socket: second.socket, homeKey: grant.homeKey, deviceId: grant.deviceId });
    first.cut();
    await expect.poll(() => second.carried()).toBe(1);
    await expect.poll(() => run.state().contact).toBe("in-reach");
    expect(first.carried()).toBe(3);

    // Its connection stops renewing it, and the route it left is no route:
    // out of reach, the same computer, nothing forgotten or dialed elsewhere.
    now += ROUTE_LEASE_MS;
    second.cut();
    await expect.poll(() => run.state().contact).toBe("lost");
    expect(second.carried()).toBe(1);
    expect(run.state().removed).toBe(false);
    // As it was, with where the home said it runs, which its welcome told the run.
    expect(new JoinedHome(dataDir).read()?.grant).toEqual({ ...grant, onHomeMac: false });
    expect(at.pairing.list()).toEqual([expect.objectContaining({ id: grant.deviceId })]);

    // Renewed, it is in reach again where it was.
    route.publish(two, { socket: second.socket, homeKey: grant.homeKey, deviceId: grant.deviceId });
    await expect.poll(() => run.state().contact).toBe("in-reach");
    run.stop();
    expect(await run.ended).toBe("stopped");
  });

  // INF-247, the captain's pick on INF-460, and INF-472: the Mac mini joined
  // as `work` through the home's SSH connection, whose grant names only that
  // connection's far end. The home's Update holds that connection
  // (`SshConnections.hold`), so the controller here has withdrawn its route
  // before the update starts, and nothing here can dial the home. Updated
  // before its run heard where it runs, the update keeps the home's word
  // from its own arguments, so its agent follows it: an app on a separate
  // Mac, and the low priority another user here always had.
  it("keeps where it runs from the home's word as an update sets its agent up anew while the home holds its connection", async () => {
    const PROCESS_TYPE = "<key>ProcessType</key>\n\t<string>Interactive</string>";
    for (const [locality, separate] of [
      ["elsewhere", true],
      ["this-mac", false],
    ] as const) {
      const at = await home();
      const joining = await forward(at.at);
      const { link } = at.pairing.invite(
        { kind: "work" },
        { remoteLogin: "builder@mini.local", via: "ssh", locality },
      );
      await at.connection().settled();
      // Kept as a join kept it before its home said where it runs.
      const grant = await claimLink(
        link,
        { kind: "work", name: "Mac mini", user: BUILDER },
        { target: { socket: joining.socket } },
      );
      expect(grant.onHomeMac).toBeUndefined();
      const dataDir = scratchDir("infinitary-helper-");
      new JoinedHome(dataDir).join(grant, Date.now());
      const expected = { homeKey: grant.homeKey, deviceId: grant.deviceId };

      // The home's SSH connection runs the controller here, which publishes
      // its route once the home's forward is in place.
      const input = new PassThrough();
      const output = new PassThrough();
      let said = "";
      output.on("data", (chunk: Buffer) => {
        said += chunk.toString();
      });
      const ended = connectFromHome({
        dataDir,
        expected,
        input,
        output,
        socketBase: socketScratchDir("fm-b-"),
        agent: async () => "running",
      });
      const socket = await vi.waitFor(() => {
        const first = readSshMessage(controllerSaysSchema, said.split("\n")[0] ?? "");
        if (first?.firstmate !== "socket") throw new Error("The controller said no socket yet.");
        return first.socket;
      });
      const forwarded = await forwardSocket(splitDialAddress(at.at)?.port ?? 0, socket);
      forwards.push(forwarded);
      input.write(sshMessageLine({ firstmate: "forwarded", v: SSH_MESSAGE_VERSION }));
      await expect.poll(() => new HomeRoute(dataDir).current(grant)).toBe(socket);

      // The home's Update holds its connection: the SSH session ends, and
      // the route goes with it, before anything is sent.
      input.end();
      expect(await ended).toBe("ended");
      expect(new HomeRoute(dataDir).current(grant)).toBeNull();
      const carried = forwarded.carried();
      // The grant alone reads the home's own Mac: `work`, through its SSH.
      expect(separateMac(dataDir), locality).toBe(false);
      const contacts: WorkDeviceContact[] = [];
      at.connection().onWorkDevice((contact) => contacts.push(contact));
      const background: BackgroundContext = {
        flavor: "dev",
        dataDir,
        homeDir: scratchDir("infinitary-helper-user-"),
        uid: 502,
        launchctl: async () => ({ ok: true, output: "" }),
      };
      const sent = join(scratchDir("infinitary-helper-sent-"), "Infinitary.app");
      mkdirSync(join(sent, "Contents", "MacOS"), { recursive: true });
      writeFileSync(join(sent, "Contents", "MacOS", "Infinitary"), "#!/bin/sh\n", { mode: 0o755 });
      // What the home's list found of where it joined from, which its Update names.
      const onThisMac = at.pairing.list().find(({ id }) => id === grant.deviceId)?.onThisMac;
      expect(onThisMac, locality).toBe(!separate);
      expect(
        await updateFromHome(
          { dataDir, background, backgroundEnv: {}, expected, onHomeMac: onThisMac },
          sent,
        ),
      ).toEqual({ firstmate: "updated", background: "running" });
      const agent = join(
        background.homeDir,
        "Library",
        "LaunchAgents",
        `${serviceLabel("dev")}.plist`,
      );
      if (separate) expect(readFileSync(agent, "utf8"), locality).toContain(PROCESS_TYPE);
      else expect(readFileSync(agent, "utf8"), locality).not.toContain("ProcessType");
      // The grant keeps the home's word: later runs read it, whatever the agent's text says.
      expect(new JoinedHome(dataDir).read()?.grant.onHomeMac, locality).toBe(!separate);
      writeFileSync(agent, "not a priority reading");
      expect(separateMac(dataDir), locality).toBe(separate);
      // Nothing dialed the home while it held its connection.
      expect(forwarded.carried(), locality).toBe(carried);
      expect(contacts).toEqual([]);
    }
  });

  it("moves a computer joined by a command onto the home's SSH when the home finds it again by its address", async () => {
    const at = await home();
    const dataDir = scratchDir("infinitary-helper-");
    const joined = await join_(await at.link(), dataDir, person().io);
    if (!joined.ok) throw new Error(joined.reason);
    expect(joined.grant).not.toHaveProperty("via");
    mkdirSync(join(dataDir, "accounts"), { recursive: true });
    writeFileSync(join(dataDir, "accounts", "kept"), "a sign-in\n");
    const before = new JoinedHome(dataDir).read();

    // This Mac's address changes, so the command's grant dials where it was.
    await at.move();
    const through = await forward(at.at);
    const { link } = at.pairing.invite(
      { kind: "work" },
      { remoteLogin: "builder@mini.local", via: "ssh", locality: "elsewhere" },
    );
    await at.connection().settled();
    const steps: string[] = [];
    const outcome = await joinHome({
      text: link,
      dataDir,
      io: person().io,
      device: { name: "Mac mini", user: BUILDER },
      timeoutMs: 2_000,
      dial: { target: { socket: through.socket } },
      pauseBackground: async () => {
        steps.push("paused");
        return async () => {
          steps.push("resumed");
        };
      },
      background: async () => {
        steps.push("started");
        return "running";
      },
    });

    expect(outcome).toMatchObject({ ok: true, again: true });
    expect(steps).toEqual(["paused", "started"]);
    const grant = { ...joined.grant, at: parsePairingLink(link).at, via: "ssh" };
    expect(new JoinedHome(dataDir).read()).toEqual({ ...before, grant });
    expect(readFileSync(join(dataDir, "accounts", "kept"), "utf8")).toBe("a sign-in\n");
    expect(at.pairing.list()).toEqual([expect.objectContaining({ id: joined.grant.deviceId })]);
    expect(at.pairing.sshConnections()).toEqual([
      { deviceId: joined.grant.deviceId, address: "builder@mini.local" },
    ]);
    expect(at.pairing.addressChanged(joined.grant.deviceId, ["192.168.1.40:1"])).toBe(false);

    // Its run dials only the route the home's SSH keeps, never an address.
    const now = Date.now();
    const started = startHelper({ dataDir, say: () => {}, retryMs: [20], now: () => now });
    if (!started.ok) throw new Error(started.reason);
    runs.push(started.run);
    await expect.poll(() => started.run.state().contact).toBe("lost");
    const carried = through.carried();
    const route = new HomeRoute(dataDir, () => now);
    route.publish(route.begin(), {
      socket: through.socket,
      homeKey: grant.homeKey,
      deviceId: grant.deviceId,
    });
    await expect.poll(() => started.run.state().contact).toBe("in-reach");
    expect(through.carried()).toBeGreaterThan(carried);
  });

  it("keeps a computer the home added by its address on the home's SSH, refusing a command's link", async () => {
    const at = await home();
    const through = await forward(at.at);
    const ssh = at.pairing.invite(
      { kind: "work" },
      { remoteLogin: "builder@mini.local", via: "ssh", locality: "elsewhere" },
    );
    await at.connection().settled();
    const grant = await claimLink(
      ssh.link,
      { kind: "work", name: "Mac mini", user: BUILDER },
      { target: { socket: through.socket } },
    );
    const dataDir = scratchDir("infinitary-helper-");
    new JoinedHome(dataDir).join(grant, Date.now());
    const outcome = await joinHome({
      text: await at.link(),
      dataDir,
      io: person().io,
      device: { name: "Mac mini", user: BUILDER },
      timeoutMs: 2_000,
    });
    expect(outcome).toMatchObject({ ok: false });
    expect(new JoinedHome(dataDir).read()?.grant).toEqual(grant);
  });
});
