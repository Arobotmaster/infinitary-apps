import { execFile } from "node:child_process";
import { join, resolve } from "node:path";
import { decode } from "@toon-format/toon";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { bundleAxiProcess } from "../../../tests/helpers/axiProcessBundle";
import { deferred } from "../../../tests/helpers/deferred";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { BrowserAnswer } from "../browser/crewmateCommands";
import type { CrewmateBrowser } from "../browser/taskBrowsers";
import { forkChildProcess } from "../sql/forkChildProcess";
import { AxiChannel, SHELL_CAP_ENV, type TaskShell } from "./channel";

const BIN_DIR = resolve(__dirname, "../../../resources/axi-bin");
let entry: string;
let channel: AxiChannel;
beforeAll(async () => {
  entry = await bundleAxiProcess();
}, 60_000);
afterEach(() => {
  channel?.close();
});
async function openChannel(): Promise<AxiChannel> {
  channel = await AxiChannel.open({
    spawner: forkChildProcess(entry),
    binDir: BIN_DIR,
    version: "9.9.9-test",
    keysDir: join(scratchDir("chrome-channel-"), "task-channel"),
  });
  return channel;
}
function standIn(_title: string): CrewmateBrowser & { calls: { op: string; input: unknown }[] } {
  const calls: { op: string; input: unknown }[] = [];
  const record =
    (op: string) =>
    async (input?: unknown): Promise<BrowserAnswer> => {
      calls.push({ op, input });
      return { text: "Ready" };
    };
  return {
    calls,
    navigate: record("navigate"),
    inspect: record("inspect"),
    act: record("act"),
    capture: record("capture"),
    close: record("close"),
    pages: record("pages"),
  };
}
function shell(
  granted: TaskShell,
  args: string[],
  extra: NodeJS.ProcessEnv = {},
): Promise<{ stdout: string; exitCode: number }> {
  const env = {
    PATH: [...granted.path, process.env.PATH ?? ""].join(":"),
    HOME: process.env.HOME,
    ...granted.env,
    ...extra,
  };
  return new Promise((done) => {
    execFile(
      "/bin/sh",
      ["-c", 'infinitary-browser-axi "$@"', "sh", ...args],
      { env },
      (error, stdout) =>
        done({ stdout, exitCode: error ? Number((error as { code?: number }).code ?? 1) : 0 }),
    );
  });
}

describe("strict Chrome command receipts", () => {
  it("keeps an inherited strict open when another command arrives before its timeout", async () => {
    const channel = await openChannel();
    const browser = standIn("Starting");
    const entered = deferred<void>();
    const delayed = deferred<BrowserAnswer>();
    browser.strict = () => true;
    browser.navigate = vi.fn(() => {
      entered.resolve();
      return delayed.promise;
    });
    const granted = channel.grant("task-a", { browser });
    const running = shell(granted, ["open", "http://localhost:5173/"], { [SHELL_CAP_ENV]: "5000" });
    await entered.promise;
    const concurrent = shell(granted, ["snapshot"], { [SHELL_CAP_ENV]: "1500" });
    const busy = await concurrent;
    expect(busy.exitCode).toBe(1);
    expect(decode(busy.stdout)).toMatchObject({ code: "BUSY" });
    const waiting = await running;
    expect(decode(waiting.stdout)).toMatchObject({ code: "RUNNING" });
    delayed.resolve({
      text: "Chrome did not start: sandbox failure",
      refused: "refused",
      startupError: {
        name: "ChromeUnavailable",
        message: "sandbox failure",
        reason: "would-not-start",
      },
    });
    const result = await shell(granted, []);
    expect(decode(result.stdout)).toMatchObject({ code: "would-not-start" });
    expect(browser.navigate).toHaveBeenCalledTimes(1);
    expect(browser.calls.filter((call) => call.op === "inspect")).toEqual([]);
  });
});
