import { execFile } from "node:child_process";
import { readFile, realpath } from "node:fs/promises";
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

  constructor(private readonly snapshot: () => Promise<Snapshot | undefined> = systemSnapshot) {}

  reset(): void {
    this.baseline = undefined;
  }

  async read(): Promise<NetworkObservation> {
    const snapshot = await this.snapshot().catch(() => undefined);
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
      rxBytesPerSecond: (Number(rx) * 1000) / sampleMs,
      txBytesPerSecond: (Number(tx) * 1000) / sampleMs,
    };
  }
}

async function macSnapshot(): Promise<Snapshot | undefined> {
  const options = { env: hostEnv({ LC_ALL: "C" }), timeout: 2_000, maxBuffer: 1024 * 1024 };
  const [netstat, ports] = await Promise.allSettled([
    exec("/usr/sbin/netstat", ["-ibn"], options),
    exec("/usr/sbin/networksetup", ["-listallhardwareports"], options),
  ]);
  if (netstat.status !== "fulfilled" || ports.status !== "fulfilled") return undefined;
  const { stdout } = netstat.value;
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
  return entries.length
    ? { scope: "host-uplink", counters: entries, at: performance.now() }
    : undefined;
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
  return virtualMachine;
}

async function linuxSnapshot(): Promise<Snapshot | undefined> {
  if (hostPlatform() !== "linux") return undefined;
  const [raw, release, routes] = await Promise.all([
    readFile("/proc/net/dev", "utf8"),
    readFile("/proc/sys/kernel/osrelease", "utf8"),
    readFile("/proc/net/route", "utf8"),
  ]);
  const defaultInterfaces = new Set(
    routes
      .split("\n")
      .slice(1)
      .flatMap((line) => {
        const fields = line.trim().split(/\s+/);
        return fields[0] && fields[1] === "00000000" ? [fields[0]] : [];
      }),
  );
  const wsl = /microsoft/i.test(release);
  const vm = wsl ? true : await inVirtualMachine();
  const guest = vm === true;
  const pod = Boolean(process.env.KUBERNETES_SERVICE_HOST);
  if (!pod && vm === undefined) return undefined;
  if (guest && defaultInterfaces.size !== 1) return undefined;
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
    if (
      guest
        ? !defaultInterfaces.has(name)
        : pod && !physical
          ? !defaultInterfaces.has(name)
          : !physical
    )
      continue;
    const ifindex = (await readFile(`/sys/class/net/${name}/ifindex`, "utf8")).trim();
    entries.push({
      name,
      identity: `${path}:${ifindex}`,
      rx: BigInt(fields[0] ?? "0"),
      tx: BigInt(fields[8] ?? "0"),
    });
  }
  const selected =
    !guest && entries.some((entry) => !entry.identity.includes("/devices/virtual/"))
      ? entries.filter((entry) => !entry.identity.includes("/devices/virtual/"))
      : entries;
  selected.sort((a, b) => a.name.localeCompare(b.name));
  if (!selected.length) return undefined;
  if (vm === undefined && selected.some((entry) => !entry.identity.includes("/devices/virtual/")))
    return undefined;
  const scope =
    pod && selected.every((entry) => entry.identity.includes("/devices/virtual/"))
      ? "namespace-default-route"
      : guest
        ? "guest-default-route"
        : "host-uplink";
  return { scope, counters: selected, at: performance.now() };
}
