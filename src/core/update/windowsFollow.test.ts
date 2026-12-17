import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { writeInstalled } from "../helper/background";
import { beginTrial, endTrial, setAside, setAsidePath } from "../helper/updateTrial";
import { buildDownloadUrl, buildUpdateTarget } from "./updateChannels";
import { createInstalledUpdateChecker, WINDOWS_COPY_LOOK_MS } from "./updateChecker";

// INF-12171's approved plan, part 2 item 8 ("Give the Windows work its own
// copy, as on a Mac"): a Windows window follows the home's version by its
// installer only while the work there keeps a copy of its own, which the
// installer never ends (docs/view.md, "Following the home's version"). Its
// installer running beside a copy is the Windows update check's
// (tests/windows/windows-work-copy.spec.ts); this is the follow's own choice.

const BUILDS = "https://builds.example.invalid/infinitary-builds.json";
const HOME_VERSION = "0.8.19-alpha.3";
const INSTALLER = "the home's version's Windows installer";
const sha256Of = (text: string) => createHash("sha256").update(text).digest("hex");

function windowsWindow(keepsOwnCopy: () => boolean) {
  const userDataDir = join(scratchDir("inf-windows-follow-"), "data");
  mkdirSync(userDataDir);
  const name = `Infinitary-${HOME_VERSION}-windows-x64-setup.exe`;
  const url = buildDownloadUrl(HOME_VERSION, name);
  const release = buildUpdateTarget({
    version: HOME_VERSION,
    assetName: `Infinitary-${HOME_VERSION}-universal.zip`,
    sha256: "a".repeat(64),
    sourceCommit: "c".repeat(40),
  });
  const asked: string[] = [];
  const fetchImpl = vi.fn(async (input: string | URL | Request) => {
    const href = String(input);
    asked.push(href);
    if (href === BUILDS)
      return Response.json({
        schemaVersion: 1,
        channels: {
          alpha: {
            version: HOME_VERSION,
            releaseUrl: release.releaseUrl,
            sourceCommit: release.sourceCommit,
            systems: { windows: { x64: { exe: { url, sha256: sha256Of(INSTALLER) } } } },
          },
        },
      });
    if (href === url) return new Response(INSTALLER);
    return new Response("not here", { status: 404 });
  }) as unknown as typeof fetch;
  const end = vi.fn();
  const updates = createInstalledUpdateChecker({
    app: { version: "0.8.18", packaged: false, userDataDir, platform: "win32" },
    openExternal: () => {},
    env: { INFINITARY_UPDATE_WINDOWS_INSTALLER: "1", INFINITARY_UPDATE_BUILDS_URL: BUILDS },
    fetchImpl,
    followWindows: { end, keepsOwnCopy, workDataDir: userDataDir },
  });
  return { updates, asked, url, end, workDataDir: userDataDir };
}

/**
 * The work's update on trial as `keepWindows` leaves it: the entry file and
 * the record naming `before` set aside, the record naming the new copy.
 */
function workOnTrial(workDataDir: string, before: string, copies: string) {
  mkdirSync(join(workDataDir, "app"), { recursive: true });
  const service = { label: "Infinitary work", file: join(workDataDir, "work-task.xml") };
  writeFileSync(service.file, `<Command>${before}</Command>\n`);
  writeInstalled(workDataDir, { service, app: before });
  const previous = setAsidePath(workDataDir);
  setAside(previous, [{ path: service.file }, { path: join(workDataDir, "installed.json") }]);
  const copy = join(copies, "a1b2c3-0.8.19-alpha.3", "Infinitary.exe");
  writeInstalled(workDataDir, { service, app: copy });
  beginTrial(workDataDir, copy, previous);
}

describe("a Windows window that also runs a home's work follows the home's version", () => {
  it("cannot while the work still starts from the installed app, which its installer would end", async () => {
    const f = windowsWindow(() => false);
    expect(await f.updates.follow?.(HOME_VERSION)).toEqual({ ok: false, reason: "installation" });
    expect(f.asked).toEqual([]);
  });

  it("follows once the work keeps a copy of its own, reading that exact version's installer from the builds file", async () => {
    const f = windowsWindow(() => true);
    expect(await f.updates.follow?.(HOME_VERSION)).toEqual({ ok: true });
    expect(f.asked).toContain(BUILDS);
  });

  it("installs nothing when the work let its copy go while the crew's work was saved", async () => {
    let keeps = true;
    const f = windowsWindow(() => keeps);
    expect(await f.updates.follow?.(HOME_VERSION)).toEqual({ ok: true });
    keeps = false;
    expect(await f.updates.installFollowed?.(HOME_VERSION, () => true)).toEqual({
      ok: false,
      problem: m.updateNotFollowed(),
    });
    // The installer was downloaded and checked, then never handed over.
    expect(f.asked).toContain(f.url);
    expect(f.end).not.toHaveBeenCalled();
  });
  // INF-12178's review, finding F3: the captain chose "Check again once the work keeps its
  // copy, then follow when idle"; the work writes its copy from its own process.
  it("looks again until the work keeps a copy of its own, then says so once", () => {
    vi.useFakeTimers();
    try {
      let keeps = false;
      const f = windowsWindow(() => keeps);
      const ready = vi.fn();
      const stop = f.updates.whenFollowable?.(ready);
      vi.advanceTimersByTime(WINDOWS_COPY_LOOK_MS * 3);
      expect(ready).not.toHaveBeenCalled();
      keeps = true;
      vi.advanceTimersByTime(WINDOWS_COPY_LOOK_MS);
      expect(ready).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(WINDOWS_COPY_LOOK_MS * 3);
      expect(ready).toHaveBeenCalledTimes(1);
      stop?.();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops looking when asked, before the copy is kept", () => {
    vi.useFakeTimers();
    try {
      let keeps = false;
      const f = windowsWindow(() => keeps);
      const ready = vi.fn();
      expect(f.updates.whenFollowable).toBeDefined();
      const stop = f.updates.whenFollowable?.(ready);
      stop?.();
      keeps = true;
      vi.advanceTimersByTime(WINDOWS_COPY_LOOK_MS * 3);
      expect(ready).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  // INF-12178's review, findings F19 and F24: the first copy names itself in installed.json before
  // its trial decides, and that trial goes back to the installed app the window's installer
  // replaces; a later trial goes back to the copy before, which the installer never touches.
  it("holds the follow and its look while the work's first copy is on trial, then follows once it ends", async () => {
    vi.useFakeTimers();
    try {
      const f = windowsWindow(() => true);
      workOnTrial(
        f.workDataDir,
        join(scratchDir("programs-"), "Infinitary", "Infinitary.exe"),
        scratchDir("infinitary-work-"),
      );
      expect(await f.updates.follow?.(HOME_VERSION)).toEqual({ ok: false, reason: "installation" });
      const ready = vi.fn();
      const stop = f.updates.whenFollowable?.(ready);
      vi.advanceTimersByTime(WINDOWS_COPY_LOOK_MS * 3);
      expect(ready).not.toHaveBeenCalled();
      expect(endTrial(f.workDataDir)).toBe(true);
      vi.advanceTimersByTime(WINDOWS_COPY_LOOK_MS);
      expect(ready).toHaveBeenCalledTimes(1);
      stop?.();
    } finally {
      vi.useRealTimers();
    }
  });

  it("follows while a later copy is on trial, whose way back is the copy before", async () => {
    const f = windowsWindow(() => true);
    const copies = scratchDir("infinitary-work-");
    workOnTrial(f.workDataDir, join(copies, "a1b2c3-0.8.18", "Infinitary.exe"), copies);
    expect(await f.updates.follow?.(HOME_VERSION)).toEqual({ ok: true });
  });
});
