import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { type AddressInfo, createServer, type Server } from "node:net";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { hostEnv } from "../src/core/hostEnv";
import { scratchDir } from "./helpers/scratchDirs";

// alpha.102's Ubuntu 26.04 container check ran on a runner hosted in AWS, and
// apt fetched from that runner's own mirror at 72-145 kB/s seven times, which
// held the alpha 133 minutes: apt's mirror method moves on only when a mirror
// fails. scripts/apt-next-mirror.sh drops a mirror that answers slowly.
//
// alpha.193's Ubuntu 24.04 container check ran on a runner that could resolve
// no mirror's name for more than five minutes: the helper dropped the mirrors
// it could not reach as slow, and apt-get failed on the last one. The helper
// keeps the list and waits for the network while no mirror takes a connection.

// Each mirror is a listener on this machine standing in for one in a list as
// scripts/linux-store-case.sh writes it on such a runner, so the helper's
// check that a mirror takes a connection never leaves this machine. A mirror
// the runner cannot reach is a port nobody listens on, until `reach` opens it.
type Mirror = { url: string; reach: () => Promise<void> };
const servers: Server[] = [];

async function listen(port: number) {
  const server = createServer((socket) => socket.destroy());
  servers.push(server);
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
  return server;
}

async function mirror(reachable: boolean): Promise<Mirror> {
  const server = await listen(0);
  const port = (server.address() as AddressInfo).port;
  if (!reachable) await new Promise((done) => server.close(done));
  return {
    url: `http://127.0.0.1:${port}/ubuntu/`,
    reach: async () => {
      await listen(port);
    },
  };
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => new Promise((done) => server.close(() => done(null)))),
  );
});

const listOf = (mirrors: Mirror[]) =>
  mirrors.map((mirror, index) => `${mirror.url}\tpriority:${index + 1}\n`).join("");

// Each test runs the helper for a few seconds of real time, most of it the
// helper's own one-second sleeps: the slowest test's fastest measured run took
// 6.1 s (docs/test-cohorts.md, "A budget").
vi.setConfig({ testTimeout: 35_000 });

// The helper's window and floor, shortened so a test takes seconds.
const WINDOW = 2;
const FLOOR_KIB = 256;

type Pace = { kibPerSecond: number; seconds: number; status?: number };

/** What a test does while the helper runs: wait for words it says, and make apt-get fail. */
type Run = { said: (words: string) => Promise<void>; fail: () => void };

/**
 * Runs the helper on `apt-get update` with a stand-in apt-get that writes
 * into the folder's partial downloads at the pace `paces` names for whichever
 * mirror heads the list, then exits with that pace's status. While that
 * mirror takes no connection, the stand-in sends nothing until `fail` is
 * called, then exits 100, as apt-get does when it can reach no mirror;
 * `failAtOnce` calls it before the helper starts.
 */
async function fetchWith(
  mirrors: Mirror[],
  paces: Map<Mirror, Pace>,
  {
    failAtOnce = false,
    networkSeconds = 600,
    during = async (_run: Run) => {},
  }: { failAtOnce?: boolean; networkSeconds?: number; during?: (run: Run) => Promise<void> } = {},
) {
  const root = scratchDir("inf-apt-next-mirror-");
  const bin = join(root, "bin");
  const folder = join(root, "apt");
  const calls = join(root, "calls");
  const failNow = join(root, "fail-now");
  mkdirSync(bin);
  mkdirSync(join(folder, "archives", "partial"), { recursive: true });
  mkdirSync(join(folder, "lists", "partial"), { recursive: true });
  if (mirrors.length > 0) writeFileSync(join(folder, "mirrors.txt"), listOf(mirrors));
  writeFileSync(calls, "");
  if (failAtOnce) writeFileSync(failNow, "");
  writeFileSync(
    join(bin, "apt-get"),
    [
      "#!/bin/bash",
      'first="$(head -n 1 "$FOLDER/mirrors.txt" | cut -f 1)"',
      'echo "apt-get $* from $first" >> "$CALLS"',
      'IFS=: read -r host port < <(sed -E "s#^http://([^/]+)/.*#\\1#" <<<"$first")',
      'if ! (exec 3<>"/dev/tcp/$host/$port") 2>/dev/null; then',
      '  until [[ -e "$FAIL_NOW" ]]; do sleep 0.2; done',
      "  exit 100",
      "fi",
      'pace="$(printf "%s\\n" "$PACES" | awk -v m="$first" \'$1 == m { print $2, $3, $4 }\')"',
      'read -r kib seconds status <<<"$pace"',
      "for ((s = 0; s < seconds; s++)); do",
      '  head -c $((kib * 1024)) /dev/zero >> "$FOLDER/lists/partial/$RANDOM"',
      "  sleep 1",
      "done",
      'exit "$status"',
    ].join("\n"),
    { mode: 0o755 },
  );
  const child = spawn("bash", ["scripts/apt-next-mirror.sh", folder, "update", "-qq"], {
    env: {
      ...hostEnv(),
      PATH: `${bin}:${hostEnv().PATH}`,
      FOLDER: folder,
      CALLS: calls,
      FAIL_NOW: failNow,
      PACES: [...paces]
        .map(
          ([mirror, pace]) =>
            `${mirror.url} ${pace.kibPerSecond} ${pace.seconds} ${pace.status ?? 0}`,
        )
        .join("\n"),
      APT_MIRROR_WINDOW_SECONDS: String(WINDOW),
      APT_MIRROR_FLOOR_KIB: String(FLOOR_KIB),
      APT_MIRROR_NETWORK_SECONDS: String(networkSeconds),
    },
  });
  let stderr = "";
  child.stderr.on("data", (piece) => {
    stderr += piece;
  });
  const closed = new Promise<number | null>((done) => child.on("close", done));
  try {
    await during({
      said: (words) => vi.waitFor(() => expect(stderr).toContain(words), { interval: 100 }),
      fail: () => writeFileSync(failNow, ""),
    });
  } catch (error) {
    child.kill();
    writeFileSync(failNow, "");
    await closed;
    throw error;
  }
  const status = await closed;
  return {
    status,
    stderr,
    calls: readFileSync(calls, "utf8").trim().split("\n"),
    list: mirrors.length > 0 ? readFileSync(join(folder, "mirrors.txt"), "utf8") : "",
  };
}

it("moves to the next mirror when the one in use sends less than the floor", async () => {
  const [ec2, azure, archive] = [await mirror(true), await mirror(true), await mirror(true)];
  const result = await fetchWith(
    [ec2, azure, archive],
    new Map([
      [ec2, { kibPerSecond: 16, seconds: 30 }],
      [azure, { kibPerSecond: 4096, seconds: 1 }],
    ]),
  );
  expect(result.status).toBe(0);
  expect(result.calls).toEqual([
    `apt-get update -qq from ${ec2.url}`,
    `apt-get update -qq from ${azure.url}`,
  ]);
  expect(result.list).toBe(`${azure.url}\tpriority:2\n${archive.url}\tpriority:3\n`);
  expect(result.stderr).toContain(`${ec2.url} sent`);
});

it("keeps a mirror that sends faster than the floor, however long the download", async () => {
  const [azure, archive] = [await mirror(true), await mirror(true)];
  const result = await fetchWith(
    [azure, archive],
    new Map([[azure, { kibPerSecond: 1024, seconds: 3 }]]),
  );
  expect(result.status).toBe(0);
  expect(result.calls).toEqual([`apt-get update -qq from ${azure.url}`]);
  expect(result.list).toBe(listOf([azure, archive]));
});

it("waits on the last mirror however slow it is, since there is nothing to move to", async () => {
  const archive = await mirror(true);
  const result = await fetchWith([archive], new Map([[archive, { kibPerSecond: 16, seconds: 3 }]]));
  expect(result.status).toBe(0);
  expect(result.calls).toEqual([`apt-get update -qq from ${archive.url}`]);
  expect(result.list).toBe(listOf([archive]));
});

it("answers apt-get's own failure without moving on while a mirror takes a connection", async () => {
  const [azure, archive] = [await mirror(true), await mirror(true)];
  const result = await fetchWith(
    [azure, archive],
    new Map([[azure, { kibPerSecond: 0, seconds: 0, status: 100 }]]),
  );
  expect(result.status).toBe(100);
  expect(result.calls).toEqual([`apt-get update -qq from ${azure.url}`]);
  expect(result.list).toBe(listOf([azure, archive]));
});

it("answers apt-get's own failure at once in a container with no mirror list, as on Ubuntu Ports", async () => {
  const result = await fetchWith([], new Map(), { failAtOnce: true });
  expect(result.status).toBe(100);
  expect(result.calls).toEqual(["apt-get update -qq from"]);
});

it("keeps the mirror in use through a window in which no mirror takes a connection", async () => {
  const [azure, archive] = [await mirror(false), await mirror(false)];
  const result = await fetchWith(
    [azure, archive],
    new Map([[azure, { kibPerSecond: 0, seconds: 0 }]]),
    {
      during: async ({ said, fail }) => {
        await said(`not ${azure.url} slow; keeping it`);
        fail();
        await said("waiting for a mirror to take a connection");
        await azure.reach();
      },
    },
  );
  expect(result.status).toBe(0);
  expect(result.list).toBe(listOf([azure, archive]));
});

it("runs apt-get again once a mirror takes a connection after it failed while none did", async () => {
  const [azure, archive] = [await mirror(false), await mirror(false)];
  const result = await fetchWith(
    [azure, archive],
    new Map([[azure, { kibPerSecond: 0, seconds: 0 }]]),
    {
      failAtOnce: true,
      during: async ({ said }) => {
        await said("waiting for a mirror to take a connection");
        await azure.reach();
      },
    },
  );
  expect(result.status).toBe(0);
  expect(result.calls).toEqual([
    `apt-get update -qq from ${azure.url}`,
    `apt-get update -qq from ${azure.url}`,
  ]);
});

it("runs apt-get again when the network came back before apt-get failed", async () => {
  const [azure, archive] = [await mirror(false), await mirror(false)];
  // apt-get keeps waiting on a connection it made before the network came back.
  const result = await fetchWith(
    [azure, archive],
    new Map([[azure, { kibPerSecond: 0, seconds: 0 }]]),
    {
      during: async ({ said, fail }) => {
        await said(`not ${azure.url} slow; keeping it`);
        await azure.reach();
        await said(`judge ${azure.url} afresh`);
        fail();
      },
    },
  );
  expect(result.status).toBe(0);
  expect(result.calls).toEqual([
    `apt-get update -qq from ${azure.url}`,
    `apt-get update -qq from ${azure.url}`,
  ]);
  expect(result.list).toBe(listOf([azure, archive]));
});

it("gives up with apt-get's status when no mirror takes a connection within the wait", async () => {
  const [azure, archive] = [await mirror(false), await mirror(false)];
  const result = await fetchWith([azure, archive], new Map(), {
    failAtOnce: true,
    networkSeconds: 3,
  });
  expect(result.status).toBe(100);
  expect(result.calls).toEqual([`apt-get update -qq from ${azure.url}`]);
  expect(result.stderr).toContain("no mirror took a connection in 3s");
});
