/**
 * Which program a new working copy's dependency install starts (the bug
 * fixed: a newly installed Node whose bin folder held node, npm, npx and
 * corepack but no pnpm failed every install with `taskpolicy: posix_spawn:
 * No such file or directory`). pnpm runs through corepack there, and a path
 * with neither is named plainly.
 */
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { pnpmCommand } from "./pnpmCommand";

/** A bin folder holding these programs, as an installer lays it out. */
function binFolder(programs: string[]): string {
  const dir = join(scratchDir("infinitary-pnpm-command-"), "bin");
  mkdirSync(dir, { recursive: true });
  for (const name of programs) {
    writeFileSync(join(dir, name), "#!/bin/sh\n");
    chmodSync(join(dir, name), 0o755);
  }
  return dir;
}

const env = (...dirs: string[]): NodeJS.ProcessEnv => ({ PATH: dirs.join(delimiter) });

describe("pnpmCommand", () => {
  it("starts pnpm itself when a Node with corepack enabled holds it", async () => {
    const node = binFolder(["node", "npm", "npx", "corepack", "pnpm", "pnpx"]);
    expect(await pnpmCommand(env(node), "darwin")).toEqual(["pnpm"]);
  });

  it("starts pnpm through corepack when the Node on the path has corepack and no pnpm", async () => {
    const node = binFolder(["node", "npm", "npx", "corepack"]);
    expect(await pnpmCommand(env(node), "darwin")).toEqual(["corepack", "pnpm"]);
  });

  it("prefers the person's own pnpm in a later folder over corepack in an earlier one", async () => {
    const node = binFolder(["node", "npm", "npx", "corepack"]);
    const homebrew = binFolder(["pnpm"]);
    expect(await pnpmCommand(env(node, homebrew), "darwin")).toEqual(["pnpm"]);
  });

  it("finds nothing when the path holds neither pnpm nor corepack", async () => {
    const node = binFolder(["node", "npm", "npx"]);
    expect(await pnpmCommand(env(node), "darwin")).toBeNull();
  });
});
