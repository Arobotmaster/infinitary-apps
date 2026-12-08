import { afterEach, describe, expect, it, vi } from "vitest";
import { type BrowserConnection, browserAxi } from "./browserCommands";
import { runTaskAxiCli } from "./cli";

afterEach(() => vi.unstubAllEnvs());

describe("INA-31 Chrome-only command", () => {
  it("passes the selected engine and executable to the task browser", async () => {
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
        "--chrome-path",
        "/opt/chrome-for-testing/chrome",
      ],
      { write: () => undefined },
    );
    expect(calls).toEqual([
      {
        op: "navigate",
        input: {
          url: "http://localhost:5173/",
          engine: "chrome",
          chromePath: "/opt/chrome-for-testing/chrome",
        },
      },
    ]);
  });
});
