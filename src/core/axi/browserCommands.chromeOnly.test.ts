import { decode } from "@toon-format/toon";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type BrowserConnection, browserAxi } from "./browserCommands";
import { runTaskAxiCli } from "./cli";

const originalExitCode = process.exitCode;
afterEach(() => {
  vi.unstubAllEnvs();
  process.exitCode = originalExitCode;
});

describe("INA-31 Chrome-only command", () => {
  it("passes the selected engine to the task browser", async () => {
    vi.stubEnv("FONTCONFIG_FILE", "");
    const calls: unknown[] = [];
    const browser: BrowserConnection = {
      call: async (_command, op, input) => {
        calls.push({ op, input });
        return { kind: "answer", answer: { text: "Opened the page." } };
      },
    };
    await runTaskAxiCli(
      browserAxi("1.0.0", async () => browser),
      [
        "open",
        "http://localhost:5173/",
        "--engine",
        "chrome",
        "--fontconfig",
        "/tmp/task-fonts/fonts.conf",
      ],
      { write: () => undefined },
    );
    expect(calls).toEqual([
      {
        op: "navigate",
        input: {
          url: "http://localhost:5173/",
          engine: "chrome",
          fontconfig: "/tmp/task-fonts/fonts.conf",
        },
      },
    ]);
  });
  it("prints the startup error category and original diagnostic with a nonzero exit", async () => {
    process.exitCode = 0;
    let output = "";
    const browser: BrowserConnection = {
      call: async () => ({
        kind: "answer",
        answer: {
          text: "ChromeUnavailable: Chrome did not answer: sandbox failure",
          refused: "refused",
          startupError: {
            name: "ChromeUnavailable",
            message: "Chrome did not answer: sandbox failure",
          },
        },
      }),
    };
    await runTaskAxiCli(
      browserAxi("1.0.0", async () => browser),
      ["open", "http://localhost:5173/", "--engine", "chrome"],
      {
        write: (chunk) => {
          output += chunk;
        },
      },
    );
    expect(process.exitCode).not.toBe(0);
    expect(decode(output)).toMatchObject({
      code: "ChromeUnavailable",
      error: "ChromeUnavailable: Chrome did not answer: sandbox failure",
    });
  });
  it.each(["not-installed", "too-old", "would-not-start"] as const)(
    "returns the %s startup category",
    async (reason) => {
      process.exitCode = 0;
      let output = "";
      const browser: BrowserConnection = {
        call: async () => ({
          kind: "answer",
          answer: {
            text: `ChromeUnavailable: ${reason}`,
            refused: "refused",
            startupError: { name: "ChromeUnavailable", message: reason, reason },
          },
        }),
      };
      await runTaskAxiCli(
        browserAxi("1.0.0", async () => browser),
        ["open", "http://localhost:5173/", "--engine", "chrome"],
        {
          write: (chunk) => {
            output += chunk;
          },
        },
      );
      expect(process.exitCode).not.toBe(0);
      expect(decode(output)).toMatchObject({ code: reason, error: `ChromeUnavailable: ${reason}` });
    },
  );
});
