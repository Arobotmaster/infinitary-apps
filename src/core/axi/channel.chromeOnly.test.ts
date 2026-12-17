import { execFile } from "node:child_process";
import { join, resolve } from "node:path";
import { decode } from "@toon-format/toon";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { bundleAxiProcess } from "../../../tests/helpers/axiProcessBundle";
import { deferred } from "../../../tests/helpers/deferred";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { harness } from "../../../tests/helpers/taskBrowserStandIn";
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
  vi.useRealTimers();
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
  it.each(["shell limit", "command limit"])(
    "keeps a strict Chrome startup failure beyond the %s",
    async (limit) => {
      const channel = await openChannel();
      const browser = standIn("Starting");
      const entered = deferred<void>();
      const delayed = deferred<BrowserAnswer>();
      browser.navigate = vi.fn(() => {
        entered.resolve();
        return delayed.promise;
      });
      const granted = channel.grant("task-a", { browser });
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const running = shell(
        granted,
        ["open", "http://localhost:5173/", "--engine", "chrome"],
        limit === "shell limit" ? { [SHELL_CAP_ENV]: "1500" } : {},
      );
      await entered.promise;
      vi.advanceTimersToNextTimer();
      const waiting = await running;
      expect(waiting.exitCode).toBe(1);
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
      vi.useRealTimers();
      const result = await shell(granted, []);
      expect(result.exitCode).toBe(1);
      expect(decode(result.stdout)).toMatchObject({ code: "would-not-start" });
      expect(result.stdout).toContain("sandbox failure");
      expect(browser.navigate).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["shell limit", "command limit"])(
    "keeps an inherited strict open and early concurrent request beyond the %s",
    async (limit) => {
      const channel = await openChannel();
      const h = harness();
      const browser = h.browsers.forTask("task-a");
      await browser.navigate({ url: "http://localhost:5173/", engine: "chrome" });
      await browser.close();
      expect(browser.strict?.()).toBe(true);
      const entered = deferred<void>();
      const delayed = deferred<BrowserAnswer>();
      const inspect = vi.spyOn(browser, "inspect");
      browser.navigate = vi.fn(() => {
        entered.resolve();
        return delayed.promise;
      });
      const strict = browser.strict;
      const secondEntered = deferred<void>();
      let calls = 0;
      browser.strict = () => {
        if (++calls === 2) secondEntered.resolve();
        return strict?.() ?? false;
      };
      const granted = channel.grant("task-a", { browser });
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const running = shell(
        granted,
        ["open", "http://localhost:5173/"],
        limit === "shell limit" ? { [SHELL_CAP_ENV]: "5000" } : {},
      );
      await entered.promise;
      const concurrent = shell(granted, ["open", "http://localhost:5173/other"], {
        [SHELL_CAP_ENV]: "1500",
      });
      await secondEntered.promise;
      vi.advanceTimersToNextTimer();
      const busy = await concurrent;
      expect(busy.exitCode).toBe(1);
      expect(decode(busy.stdout)).toMatchObject({ code: "BUSY" });
      vi.advanceTimersToNextTimer();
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
      vi.useRealTimers();
      const result = await shell(granted, []);
      expect(result.exitCode).not.toBe(0);
      expect(decode(result.stdout)).toMatchObject({ code: "would-not-start" });
      expect(result.stdout).toContain("Chrome did not start: sandbox failure");
      expect(browser.navigate).toHaveBeenCalledTimes(1);
      expect(inspect).not.toHaveBeenCalled();
      h.browsers.closeAll();
    },
  );
  it.each([["back"], ["forward"], ["reload"], ["selectpage", "2"]])(
    "keeps the ordinary waiting response for %s in a strict session",
    async (...args) => {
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
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const pending = shell(granted, args, { [SHELL_CAP_ENV]: "1500" });
      await entered.promise;
      vi.advanceTimersToNextTimer();
      const answer = await pending;
      expect(answer.exitCode).toBe(0);
      expect(decode(answer.stdout)).toMatchObject({ running: args[0] });
      delayed.resolve({ text: "Finished" });
    },
  );
});
