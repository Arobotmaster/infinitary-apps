import { ChildProcess } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ConnectionGuardHandle, startConnectionGuard } from "@core/browser/connectionGuard";
import type { HostBrowserOpen } from "@core/host";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../../tests/helpers/scratchDirs";
import { ChromeUnavailable, createChromeEngine } from "./chromeEngine";
import { strictChromeOptions } from "./strictChromeOptions";

vi.setConfig({ testTimeout: 15_000 });
const platform = process.platform;
const NO_CLIPBOARD = {
  readText: () => "",
  keep: () => undefined,
  clear: () => undefined,
  empty: () => true,
};
const guards: ConnectionGuardHandle[] = [];
afterEach(() => {
  for (const guard of guards.splice(0)) guard.close();
});
async function opening(): Promise<{ open: HostBrowserOpen }> {
  const guard = await startConnectionGuard({
    onRefused: () => undefined,
    lookup: async () => [],
    listed: () => false,
    local: () => false,
  });
  guards.push(guard);
  return {
    open: {
      viewport: { width: 1280, height: 800 },
      proxy: {
        host: guard.host,
        port: guard.port,
        username: guard.username,
        password: guard.password,
      },
      allow: () => true,
      onNavigated: () => undefined,
      onLoadFailed: () => undefined,
      onDialog: () => undefined,
      onFileChooser: () => undefined,
      onPicker: () => undefined,
      onPopup: () => undefined,
      onPageError: () => undefined,
      onConsole: () => undefined,
      onNetwork: () => undefined,
      onGone: () => undefined,
      onClosed: () => undefined,
      onAsk: async () => false,
      onRefused: () => undefined,
      onDownload: () => undefined,
    },
  };
}
async function until<T>(read: () => T | undefined | Promise<T | undefined>): Promise<T> {
  for (let round = 0; round < 100; round++) {
    const value = await read();
    if (value !== undefined && value !== false) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("the page never showed it");
}

describe("a computer whose Chrome cannot open the browser", () => {
  it("refuses an explicit Chrome session when a managed extension is missing", async () => {
    const { open } = await opening();
    const dir = scratchDir("chrome-strict-policy-");
    const executable = join(dir, "chrome");
    writeFileSync(
      executable,
      `#!${process.execPath}\nconst out = require("node:fs").createWriteStream(null, { fd: 4 });
require("node:fs").createReadStream(null, { fd: 3 }).on("data", chunk => {
  for (const text of chunk.toString().split("\\0").filter(Boolean)) {
    const { id, method } = JSON.parse(text);
    const result = method === "Browser.getVersion" ? { product: "Chrome/157.0.0.0" } : method === "Target.getTargets" ? { targetInfos: [] } : {};
    out.write(JSON.stringify({ id, result }) + "\\0");
  }
});\n`,
      { mode: 0o755 },
    );
    const input = {
      ...open,
      engine: "chrome" as const,
      installedOnly: true as const,
      fontconfig: "/tmp/task-fonts/fonts.conf",
    };
    const profileDir = join(dir, "profile");
    const missing = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const engine = createChromeEngine({
      ...strictChromeOptions(input, profileDir),
      executable: () => executable,
      platform,
      downloadsDir: join(dir, "downloads"),
      env: () => process.env,
      clipboard: NO_CLIPBOARD,
      log: () => undefined,
      policy: async () => ({ debugging: true, extensions: [missing] }),
      extensionsMs: 0,
    });
    try {
      await expect(engine.open(input)).rejects.toMatchObject({
        reason: "extension-missing",
        extension: missing,
      });
    } finally {
      await engine.stop();
    }
  });

  it("says Chrome is not installed when the computer has none", async () => {
    const { open } = await opening();
    const dir = scratchDir("chrome-none-");
    const none = createChromeEngine({
      executable: () => undefined,
      platform,
      profileDir: join(dir, "profile"),
      downloadsDir: join(dir, "downloads"),
      env: () => process.env,
      clipboard: NO_CLIPBOARD,
      log: () => undefined,
    });
    await expect(none.open(open)).rejects.toMatchObject({ reason: "not-installed" });
  });

  /** A stand-in Chrome that answers its pipe as a Chrome of `product` would, or ends at once. */
  function standIn(dir: string, product: string | undefined): string {
    const path = join(dir, "chrome");
    const answer = product
      ? `const out = require("node:fs").createWriteStream(null, { fd: 4 });
require("node:fs").createReadStream(null, { fd: 3 }).on("data", (chunk) => {
  for (const text of chunk.toString().split("\\0").filter(Boolean)) {
    const { id } = JSON.parse(text);
    out.write(JSON.stringify({ id, result: { product: ${JSON.stringify(product)} } }) + "\\0");
  }
});`
      : "process.exit(3);";
    writeFileSync(path, `#!${process.execPath}\n${answer}\n`, { mode: 0o755 });
    return path;
  }

  it.each([
    ["too-old", "Chrome/120.0.6099.71"],
    ["would-not-start", undefined],
  ] as const)("says %s for a Chrome that answers as %s", async (reason, product) => {
    const { open } = await opening();
    const dir = scratchDir("chrome-stand-in-");
    const executable = standIn(dir, product);
    expect(existsSync(executable)).toBe(true);
    const declined = createChromeEngine({
      executable: () => executable,
      platform,
      profileDir: join(dir, "profile"),
      downloadsDir: join(dir, "downloads"),
      env: () => process.env,
      clipboard: NO_CLIPBOARD,
      log: () => undefined,
    });
    const error = await declined.open(open).then(
      () => undefined,
      (thrown: unknown) => thrown,
    );
    expect(error).toBeInstanceOf(ChromeUnavailable);
    expect(error).toMatchObject({ reason });
  });

  it("retains the too-old diagnostic if termination does not complete", async () => {
    const { open } = await opening();
    const dir = scratchDir("chrome-old-cleanup-");
    const executable = join(dir, "chrome");
    writeFileSync(
      executable,
      `#!${process.execPath}
const out = require("node:fs").createWriteStream(null, { fd: 4 });
require("node:fs").createReadStream(null, { fd: 3 }).on("data", (chunk) => {
  for (const text of chunk.toString().split("\\0").filter(Boolean)) {
    const { id, method } = JSON.parse(text);
    if (method === "Browser.getVersion") {
      process.stderr.write("old version diagnostic");
      out.write(JSON.stringify({ id, result: { product: "Chrome/120.0.6099.71" } }) + "\\0");
    }
  }
});
setInterval(() => {}, 1000);
`,
      { mode: 0o755 },
    );
    const originalKill = ChildProcess.prototype.kill;
    let child: ChildProcess | undefined;
    const blocked = vi.spyOn(ChildProcess.prototype, "kill").mockImplementation(function (
      this: ChildProcess,
      signal,
    ) {
      if (signal === "SIGKILL") {
        child = this;
        return true;
      }
      return originalKill.call(this, signal);
    });
    const engine = createChromeEngine({
      executable: () => executable,
      platform,
      profileDir: join(dir, "profile"),
      downloadsDir: join(dir, "downloads"),
      env: () => process.env,
      clipboard: NO_CLIPBOARD,
      log: () => undefined,
    });
    try {
      const error = await engine.open(open).then(
        () => undefined,
        (caught: unknown) => caught,
      );
      expect(error).toBeInstanceOf(ChromeUnavailable);
      expect(error).toMatchObject({ reason: "too-old" });
      expect((error as Error).message).toContain("older than");
      expect((error as Error).message).toContain("old version diagnostic");
      expect((error as Error).message).toContain("did not exit");
    } finally {
      blocked.mockRestore();
      if (child) originalKill.call(child, "SIGKILL");
      await engine.stop().catch(() => undefined);
    }
  });

  it("does not deliver the first page when Chrome exits during minimization", async () => {
    const { open } = await opening();
    const dir = scratchDir("chrome-minimize-exit-");
    const executable = join(dir, "chrome");
    writeFileSync(
      executable,
      `#!${process.execPath}
const out = require("node:fs").createWriteStream(null, { fd: 4 });
function send(value) { out.write(JSON.stringify(value) + "\\0"); }
require("node:fs").createReadStream(null, { fd: 3 }).on("data", (chunk) => {
  for (const text of chunk.toString().split("\\0").filter(Boolean)) {
    const { id, method, sessionId } = JSON.parse(text);
    if (method === "Browser.getWindowForTarget") {
      process.stderr.write("exit during minimization", () => process.exit(17));
      continue;
    }
    const result = method === "Browser.getVersion" ? { product: "Chrome/157.0.0.0" }
      : method === "Target.createBrowserContext" ? { browserContextId: "context-1" }
      : method === "Target.createTarget" ? { targetId: "target-1" } : {};
    send({ id, result, ...(sessionId ? { sessionId } : {}) });
    if (method === "Target.createTarget") send({ method: "Target.attachedToTarget", params: { sessionId: "session-1", targetInfo: { targetId: "target-1", type: "page", browserContextId: "context-1", url: "about:blank" } } });
  }
});
`,
      { mode: 0o755 },
    );
    const engine = createChromeEngine({
      executable: () => executable,
      platform,
      profileDir: join(dir, "profile"),
      downloadsDir: join(dir, "downloads"),
      env: () => process.env,
      clipboard: NO_CLIPBOARD,
      log: () => undefined,
    });
    try {
      const error = await engine.open(open).then(
        () => undefined,
        (caught: unknown) => caught,
      );
      expect(error).toBeInstanceOf(ChromeUnavailable);
      expect(error).toMatchObject({ reason: "would-not-start" });
      expect((error as Error).message).toContain("exit during minimization");
    } finally {
      await engine.stop().catch(() => undefined);
    }
  });

  it("can retry stopping a Chrome that did not exit within the cleanup deadline", async () => {
    const { open } = await opening();
    const dir = scratchDir("chrome-retry-cleanup-");
    const executable = join(dir, "chrome");
    writeFileSync(
      executable,
      `#!${process.execPath}
const fs = require("node:fs");
const out = fs.createWriteStream(null, { fd: 4 });
function send(value) { out.write(JSON.stringify(value) + "\\0"); }
fs.createReadStream(null, { fd: 3 }).on("data", (chunk) => {
  for (const text of chunk.toString().split("\\0").filter(Boolean)) {
    const { id, method, sessionId } = JSON.parse(text);
    const result = method === "Browser.getVersion" ? { product: "Chrome/157.0.0.0" }
      : method === "Target.createBrowserContext" ? { browserContextId: "context-1" }
      : method === "Target.createTarget" ? { targetId: "target-1" }
      : method === "Browser.getWindowForTarget" ? { windowId: 1 } : {};
    send({ id, result, ...(sessionId ? { sessionId } : {}) });
    if (method === "Target.createTarget") send({ method: "Target.attachedToTarget", params: { sessionId: "session-1", targetInfo: { targetId: "target-1", type: "page", browserContextId: "context-1", url: "about:blank" } } });
  }
});
setInterval(() => {}, 1000);
`,
      { mode: 0o755 },
    );
    const originalKill = ChildProcess.prototype.kill;
    let child: ChildProcess | undefined;
    const blocked = vi.spyOn(ChildProcess.prototype, "kill").mockImplementation(function (
      this: ChildProcess,
      signal,
    ) {
      if (signal === "SIGKILL") {
        child = this;
        return true;
      }
      return originalKill.call(this, signal);
    });
    const engine = createChromeEngine({
      executable: () => executable,
      platform,
      profileDir: join(dir, "profile"),
      downloadsDir: join(dir, "downloads"),
      env: () => process.env,
      clipboard: NO_CLIPBOARD,
      log: () => undefined,
    });
    try {
      const page = await engine.open(open);
      expect(page).toBeDefined();
      await expect(engine.stop()).rejects.toThrow("Chrome did not exit after termination");
      expect(child).toBeDefined();
      blocked.mockRestore();
      if (!child) throw new Error("The Chrome child was not retained for another stop");
      expect(child.exitCode).toBeNull();
      expect(child.signalCode).toBeNull();
      await expect(engine.stop()).resolves.toBeUndefined();
      expect(child.signalCode).toBe("SIGKILL");
      expect(engine.pages()).toEqual([]);
      expect(existsSync(join(dir, "downloads"))).toBe(false);
    } finally {
      blocked.mockRestore();
      if (child && child.exitCode === null && child.signalCode === null)
        originalKill.call(child, "SIGKILL");
      await engine.stop().catch(() => undefined);
    }
  }, 20_000);

  it("stops a Chrome that a failed open was the only use of", async () => {
    const { open } = await opening();
    const dir = scratchDir("chrome-refuses-");
    const executable = join(dir, "chrome");
    const closed = join(dir, "closed");
    // Answers as a current Chrome, refuses to make a browser, and marks Browser.close.
    writeFileSync(
      executable,
      `#!${process.execPath}
const fs = require("node:fs");
const out = fs.createWriteStream(null, { fd: 4 });
fs.createReadStream(null, { fd: 3 }).on("data", (chunk) => {
  for (const text of chunk.toString().split("\\0").filter(Boolean)) {
    const { id, method } = JSON.parse(text);
    if (method === "Browser.close") {
      fs.writeFileSync(${JSON.stringify(closed)}, "");
      process.exit(0);
    }
    const answer = method === "Target.createBrowserContext"
      ? { id, error: { code: -32000, message: "no browser here" } }
      : { id, result: method === "Browser.getVersion" ? { product: "Chrome/157.0.0.0" } : {} };
    out.write(JSON.stringify(answer) + "\\0");
  }
});
`,
      { mode: 0o755 },
    );
    const refusing = createChromeEngine({
      executable: () => executable,
      platform,
      profileDir: join(dir, "profile"),
      downloadsDir: join(dir, "downloads"),
      env: () => process.env,
      clipboard: NO_CLIPBOARD,
      log: () => undefined,
    });
    await expect(refusing.open(open)).rejects.toMatchObject({ reason: "would-not-start" });
    await until(() => existsSync(closed));
  });
  it.each(["reject", "hang"] as const)("ends a child whose startup handshake %s", async (mode) => {
    const { open } = await opening();
    const dir = scratchDir("chrome-handshake-");
    const executable = join(dir, "chrome");
    const ready = join(dir, "handshake");
    writeFileSync(
      executable,
      `#!${process.execPath}
const fs = require("node:fs");
const out = fs.createWriteStream(null, { fd: 4 });
fs.createReadStream(null, { fd: 3 }).on("data", (chunk) => {
  for (const text of chunk.toString().split("\\0").filter(Boolean)) {
    const { id, method } = JSON.parse(text);
    if (method === "Browser.getVersion") out.write(JSON.stringify({ id, result: { product: "Chrome/157.0.0.0" } }) + "\\0");
    if (method === "Target.setDiscoverTargets") {
      fs.writeFileSync(${JSON.stringify(ready)}, String(process.pid));
      process.stderr.write("handshake diagnostic");
      if (${JSON.stringify(mode)} === "reject") out.write(JSON.stringify({ id, error: { code: -32000, message: "handshake refused" } }) + "\\0");
    }
  }
});
`,
      { mode: 0o755 },
    );
    const engine = createChromeEngine({
      executable: () => executable,
      platform,
      profileDir: join(dir, "profile"),
      downloadsDir: join(dir, "downloads"),
      env: () => process.env,
      clipboard: NO_CLIPBOARD,
      log: () => undefined,
    });
    const outcome = engine.open(open).then(
      () => undefined,
      (error: unknown) => error,
    );
    await until(() => existsSync(ready));
    const pid = Number(readFileSync(ready, "utf8"));
    if (mode === "hang") await engine.stop();
    const error = await outcome;
    expect(error).toBeInstanceOf(ChromeUnavailable);
    expect((error as Error).message).toContain("handshake diagnostic");
    expect(() => process.kill(pid, 0)).toThrow();
    await engine.stop();
  });
  it("waits for a child that closes its protocol pipe before it exits", async () => {
    const { open } = await opening();
    const dir = scratchDir("chrome-pipe-closed-");
    const executable = join(dir, "chrome");
    const pidFile = join(dir, "pid");
    writeFileSync(
      executable,
      `#!${process.execPath}
const fs = require("node:fs");
fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
const out = fs.createWriteStream(null, { fd: 4 });
fs.createReadStream(null, { fd: 3 }).on("data", (chunk) => {
  for (const text of chunk.toString().split("\\0").filter(Boolean)) {
    const { id, method } = JSON.parse(text);
    const result = method === "Browser.getVersion" ? { product: "Chrome/157.0.0.0" } : {};
    out.write(JSON.stringify({ id, result }) + "\\0");
    if (method === "Target.setAutoAttach") setTimeout(() => { out.end(); setInterval(() => {}, 1000); }, 10);
  }
});
`,
      { mode: 0o755 },
    );
    const engine = createChromeEngine({
      executable: () => executable,
      platform,
      profileDir: join(dir, "profile"),
      downloadsDir: join(dir, "downloads"),
      env: () => process.env,
      clipboard: NO_CLIPBOARD,
      log: () => undefined,
    });
    const pendingOpen = engine.open(open).catch(() => undefined);
    await until(() => existsSync(pidFile));
    const pid = Number(readFileSync(pidFile, "utf8"));
    await pendingOpen;
    await engine.stop();
    expect(() => process.kill(pid, 0)).toThrow();
  });
});
