import type { HostBrowserOpen, HostBrowserPage, HostChromeFallback } from "@core/host";
import { describe, expect, it } from "vitest";
import { openInEngine } from "./engineChoice";

describe("INA-31 Chrome-only sessions", () => {
  it.each(["not-installed", "too-old", "would-not-start"] as const)(
    "returns the Chrome failure without starting another engine: %s",
    async (reason) => {
      const failure = Object.assign(new Error(`Chrome ${reason}`), { reason });
      const attempted: string[] = [];
      const page = { engine: { kind: "edge", version: "158.0.8127.107" } } as HostBrowserPage;
      const open = openInEngine({ engine: "chrome" } as HostBrowserOpen, {
        installed: [
          {
            kind: "chrome",
            open: async () => {
              attempted.push("chrome");
              throw failure;
            },
          },
          {
            kind: "edge",
            open: async () => {
              attempted.push("edge");
              return page;
            },
          },
        ],
        builtIn: async () => {
          attempted.push("built-in");
          return page;
        },
        declined: (error) =>
          error === failure ? { reason: reason as HostChromeFallback } : undefined,
        log: () => undefined,
      });
      await expect(open).rejects.toBe(failure);
      expect(attempted).toEqual(["chrome"]);
    },
  );
});
