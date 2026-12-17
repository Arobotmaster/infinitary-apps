import { execFile } from "node:child_process";
import { readFile, realpath, stat } from "node:fs/promises";
import { promisify } from "node:util";
import { type NetworkObservation, RESOURCE_MAX_SAMPLE_MS } from "@shared/resources";
import { hostEnv } from "../hostEnv";
import { hostPlatform } from "../platform";

const exec = promisify(execFile);

type Counter = { name: string; identity: string; rx: bigint; tx: bigint };
type Snapshot = {
  scope: "host-uplink" | "namespace-default-route" | "guest-default-route";
  counters: Counter[];
  at: number;
};

async function systemSnapshot(): Promise<Snapshot | undefined> {
  return hostPlatform() === "darwin" ? macSnapshot() : linuxSnapshot();
}

/** One baseline per sampler; interface identities and raw counters never leave this computer. */
export class NetworkSampler {
  private baseline: Snapshot | undefined;
  private generation = 0;
  private pending: Promise<NetworkObservation> | undefined;

  constructor(
    private readonly snapshot: () => Promise<Snapshot | undefined> = systemSnapshot,
    private readonly now: () => number = () => performance.now(),
  ) {}

  reset(): void {
    this.generation++;
    this.baseline = undefined;
  }

  read(): Promise<NetworkObservation> {
    if (this.pending) return this.pending;
    const generation = this.generation;
    const pending = this.sample(generation).finally(() => {
      if (this.pending === pending) this.pending = undefined;
    });
    this.pending = pending;
    return pending;
  }

  private async sample(generation: number): Promise<NetworkObservation> {
    const snapshot = await this.snapshot().catch(() => undefined);
    if (generation !== this.generation) return { status: "unknown", reason: "missing" };
    const previous = this.baseline;
    this.baseline = snapshot;
    if (!snapshot)
      return {
        status: "unknown",
        reason:
          hostPlatform() === "linux" || hostPlatform() === "darwin" ? "unavailable" : "unsupported",
      };
    if (
      !previous ||
      snapshot.scope !== previous.scope ||
      snapshot.counters.length !== previous.counters.length
    )
      return { status: "unknown", reason: "missing" };
    const sampleMs = snapshot.at - previous.at;
    if (sampleMs <= 0 || sampleMs > RESOURCE_MAX_SAMPLE_MS)
      return { status: "unknown", reason: "missing" };
    let rx = 0n;
    let tx = 0n;
    for (let i = 0; i < snapshot.counters.length; i++) {
      const before = previous.counters[i];
      const after = snapshot.counters[i];
      if (
        !before ||
        !after ||
        before.identity !== after.identity ||
        after.rx < before.rx ||
        after.tx < before.tx
      )
        return { status: "unknown", reason: "missing" };
      rx += after.rx - before.rx;
      tx += after.tx - before.tx;
    }
    return {
      status: "sampled",
      scope: snapshot.scope,
      sampleMs,
      ageMs: Math.max(0, this.now() - snapshot.at),
      rxBytesPerSecond: (Number(rx) * 1000) / sampleMs,
      txBytesPerSecond: (Number(tx) * 1000) / sampleMs,
    };
  }
}

async function macSnapshot(): Promise<Snapshot | undefined> {
  const options = { env: hostEnv({ LC_ALL: "C" }), timeout: 2_000, maxBuffer: 1024 * 1024 };
  const [netstat, ports] = await Promise.allSettled([
    exec("/usr/sbin/netstat", ["-ibn"], options).then(({ stdout }) => ({
      stdout,
      at: performance.now(),
    })),
    exec("/usr/sbin/networksetup", ["-listallhardwareports"], options),
  ]);
  if (netstat.status !== "fulfilled" || ports.status !== "fulfilled") return undefined;
  const { stdout, at } = netstat.value;
  const hardware = ports.value.stdout;
  const hardwarePorts = new Set(
    [...hardware.matchAll(/^Device:\s*(en\d+)\s*$/gm)].map((match) => match[1]),
  );
  if (!hardwarePorts.size) return undefined;
  const lines = stdout.trim().split("\n");
  const headers = lines.shift()?.trim().split(/\s+/) ?? [];
  // i18n-exempt: netstat's column names are system output, not UI text.
  const rxIndex = headers.indexOf("Ibytes");
  // i18n-exempt: netstat's column names are system output, not UI text.
  const txIndex = headers.indexOf("Obytes");
  if (rxIndex < 0 || txIndex < 0) return undefined;
  const entries: Counter[] = [];
  for (const line of lines) {
    const fields = line.trim().split(/\s+/);
    const name = fields[0];
    const address = fields[2];
    const rx = fields[rxIndex];
    const tx = fields[txIndex];
    if (
      !name ||
      !hardwarePorts.has(name) ||
      !address?.startsWith("<Link#") ||
      !rx ||
      !tx ||
      !/^\d+$/.test(rx) ||
      !/^\d+$/.test(tx)
    )
      continue;
    const entry = { name, identity: `${name}:${address}`, rx: BigInt(rx), tx: BigInt(tx) };
    const existing = entries.find((candidate) => candidate.name === name);
    if (existing) {
      if (
        existing.identity !== entry.identity ||
        existing.rx !== entry.rx ||
        existing.tx !== entry.tx
      )
        return undefined;
      continue;
    }
    entries.push(entry);
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return entries.length ? { scope: "host-uplink", counters: entries, at } : undefined;
}

let virtualMachine: Promise<boolean | undefined> | undefined;

function inVirtualMachine(): Promise<boolean | undefined> {
  virtualMachine ??= exec("/usr/bin/systemd-detect-virt", ["--vm"], {
    env: hostEnv(),
    timeout: 2_000,
  }).then(
    () => true,
    (error: unknown) => {
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === 1 &&
        "stdout" in error &&
        typeof error.stdout === "string" &&
        error.stdout.trim() === "none"
      )
        return false;
      return undefined;
    },
  );
  return virtualMachine.then((result) => {
    if (result === undefined) virtualMachine = undefined;
    return result;
  });
}

export function linuxDefaultInterfaces(routes: string): Set<string> {
  return new Set(
    routes
      .split("\n")
      .slice(1)
      .flatMap((line) => {
        const fields = line.trim().split(/\s+/);
        const flags = fields[3];
        // An active default route must be up and must not reject traffic.
        return fields[0] &&
          fields[1] === "00000000" &&
          fields[7] === "00000000" &&
          flags &&
          /^[0-9a-f]+$/i.test(flags) &&
          (Number.parseInt(flags, 16) & 0x201) === 1
          ? [fields[0]]
          : [];
      }),
  );
}

async function linuxSnapshot(): Promise<Snapshot | undefined> {
  if (hostPlatform() !== "linux") return undefined;
  const [counterRead, release, routes, namespace] = await Promise.all([
    readFile("/proc/net/dev", "utf8").then((raw) => ({ raw, at: performance.now() })),
    readFile("/proc/sys/kernel/osrelease", "utf8"),
    readFile("/proc/net/route", "utf8"),
    stat("/proc/self/ns/net"),
  ]);
  const { raw, at } = counterRead;
  // Linux assigns this inode to its initial network namespace (PROC_NET_INIT_INO).
  const isolated = namespace.ino !== 0xf0000000;
  const defaultInterfaces = linuxDefaultInterfaces(routes);
  const wsl = /microsoft/i.test(release);
  const vm = wsl || isolated ? (wsl ? true : undefined) : await inVirtualMachine();
  const guest = vm === true;
  if (!isolated && vm === undefined) return undefined;
  if ((isolated || guest) && defaultInterfaces.size !== 1) return undefined;
  const entries: Counter[] = [];
  for (const line of raw.split("\n").slice(2)) {
    const match = /^\s*([^:\s]+):\s*(.*)$/.exec(line);
    if (!match) continue;
    const name = match[1];
    const fields = match[2]?.trim().split(/\s+/);
    if (
      !name ||
      !fields ||
      fields.length < 16 ||
      !/^\d+$/.test(fields[0] ?? "") ||
      !/^\d+$/.test(fields[8] ?? "")
    )
      continue;
    const path = await realpath(`/sys/class/net/${name}`).catch(() => "");
    if (!path) return undefined;
    const physical = path.includes("/devices/") && !path.includes("/devices/virtual/");
    if (isolated || guest ? !defaultInterfaces.has(name) : !physical) continue;
    const ifindex = (await readFile(`/sys/class/net/${name}/ifindex`, "utf8")).trim();
    entries.push({
      name,
      identity: `${path}:${ifindex}`,
      rx: BigInt(fields[0] ?? "0"),
      tx: BigInt(fields[8] ?? "0"),
    });
  }
  const selected = entries;
  selected.sort((a, b) => a.name.localeCompare(b.name));
  if (!selected.length) return undefined;
  const scope = isolated
    ? "namespace-default-route"
    : guest
      ? "guest-default-route"
      : "host-uplink";
  return { scope, counters: selected, at };
}
