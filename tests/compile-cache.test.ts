import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, test, vi } from "vitest";
import {
  COMPILE_CACHE_FOLDER,
  compileCacheBuild,
  compileCacheFileOf,
} from "../src/main/compileCache.ts";
import { scratchDir } from "./helpers/scratchDirs.ts";

/**
 * The app turns on Node's compile cache in its data folder before its code
 * loads, so a start reads that code already compiled (the captain's "load
 * less code at start"). A cache is process-wide and cannot be turned off
 * again, so each start runs in a Node of its own, as the app's does.
 */

const repo = resolve(__dirname, "..");
// Each start is one Node loading the TypeScript compiler: measured at 0.4 s
// at its fastest, three starts to a test.
vi.setConfig({ testTimeout: 10_000 });

function start(dataDir: string, build: string): string {
  const script = `
    import { startCompileCache } from ${JSON.stringify(join(repo, "src/main/compileCache.ts"))};
    import { createRequire } from "node:module";
    const loaded = startCompileCache(${JSON.stringify(dataDir)}, ${JSON.stringify(build)});
    createRequire(${JSON.stringify(join(repo, "package.json"))})("typescript");
    loaded?.();
    process.stdout.write(loaded ? "on" : "off");
  `;
  const env = { ...process.env };
  delete env.NODE_COMPILE_CACHE;
  delete env.NODE_DISABLE_COMPILE_CACHE;
  return execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    env,
    encoding: "utf8",
  });
}

describe("the compile cache", () => {
  test("a start writes the compiled code into its build's folder and removes an older build's", () => {
    const dataDir = scratchDir("compile-cache-");
    const older = join(dataDir, COMPILE_CACHE_FOLDER, "older-build");
    mkdirSync(older, { recursive: true });
    expect(start(dataDir, "this-build")).toBe("on");
    const folder = join(dataDir, COMPILE_CACHE_FOLDER, "this-build");
    expect(readdirSync(folder).length).toBeGreaterThan(0);
    expect(existsSync(older)).toBe(false);
  });

  test("the first start, before the data folder exists, caches nothing and makes no folder", () => {
    const dataDir = join(scratchDir("compile-cache-first-"), "not-yet");
    expect(start(dataDir, "this-build")).toBe("off");
    expect(existsSync(dataDir)).toBe(false);
  });

  // Outside report #1385: every start of one installed app wrote a new cache folder, since
  // Electron answers a file inside app.asar with the time the process opened the archive. The
  // archive's own size and time name the build instead; Electron itself is not run here, so the
  // installed app is a scratch bundle whose archive is a plain file of known size and time.
  // As src/main/index.ts names a start's build, with plain Node's file system for Electron's
  // original-fs, which reads app.asar as the file it is.
  const buildAt = (version: string, entry: string) =>
    compileCacheBuild(version, statSync(compileCacheFileOf(entry)));

  test("an installed build is named by its archive's own size and time, and an update by its new ones", () => {
    const resources = join(
      scratchDir("compile-cache-installed-"),
      "Infinitary.app",
      "Contents",
      "Resources",
    );
    mkdirSync(resources, { recursive: true });
    const archive = join(resources, "app.asar");
    const entry = join(archive, "out", "main", "index.js");
    const installed = new Date("2026-12-01T18:00:00.000Z");
    writeFileSync(archive, Buffer.alloc(4096));
    utimesSync(archive, installed, installed);
    expect(buildAt("0.8.19-alpha.179", entry)).toBe("0.8.19-alpha.179-4096-1796148000000");
    const updated = new Date("2026-12-08T18:00:00.000Z");
    writeFileSync(archive, Buffer.alloc(5120));
    utimesSync(archive, updated, updated);
    expect(buildAt("0.8.19-alpha.187", entry)).toBe("0.8.19-alpha.187-5120-1796752800000");
  });

  test("a development build, whose entry is a file of its own, is named by that file", () => {
    const entry = join(scratchDir("compile-cache-source-"), "out", "main", "index.js");
    mkdirSync(join(entry, ".."), { recursive: true });
    writeFileSync(entry, Buffer.alloc(2031));
    const built = new Date("2026-12-13T20:00:00.000Z");
    utimesSync(entry, built, built);
    expect(buildAt("0.8.19-alpha.187", entry)).toBe("0.8.19-alpha.187-2031-1797192000000");
  });
});
