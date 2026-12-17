import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { accessLists, windowsZip, zipTar } from "../../../tests/helpers/windowsZip";
import { type BackgroundContext, readInstalled, writeInstalled } from "./background";
import { settleWindowsCopies } from "./update";
import {
  beginTrial,
  endTrial,
  readWentBack,
  setAside,
  setAsidePath,
  trialInProgress,
} from "./updateTrial";
import { unpackWindowsCopy, type WindowsCopies } from "./windowsCopy";
import type { Schtasks } from "./windowsTask";

/**
 * A Windows PC's own copy whose watcher a sign-out ended (INF-12171's plan,
 * part 2 item 7: "A sign-out during the wait ends the watcher. The next
 * start recovers the open trial"; docs/helper.md, "A Windows PC's own
 * copy"). The run that starts from the copy on trial starts the watcher
 * anew, here in the system's shell with a stand-in Task Scheduler that
 * records what it was asked; the PowerShell watcher's own steps are the
 * Windows check's (`updateTrial.windows.integration.test.ts`).
 */

const LABEL = "Infinitary work";

/** The work folder with a first copy kept and a second one on trial, as an update leaves it. */
async function onTrial() {
  const dataDir = join(scratchDir("work-"), "Infinitary", "work");
  mkdirSync(dataDir, { recursive: true });
  const copies: WindowsCopies = {
    localAppData: scratchDir("local-app-data-"),
    tar: zipTar(),
    powerShell: null,
    access: accessLists(),
  };
  const first = await unpackWindowsCopy(copies, "release", dataDir, windowsZip("0.1.20"));
  const second = await unpackWindowsCopy(copies, "release", dataDir, windowsZip("0.1.29"));
  const service = { label: LABEL, file: join(dataDir, "work-task.xml") };
  writeFileSync(service.file, `<Command>${first}</Command>\n`);
  writeInstalled(dataDir, { service, app: first });
  const previous = setAsidePath(dataDir);
  setAside(previous, [{ path: service.file }, { path: join(dataDir, "installed.json") }]);
  writeFileSync(service.file, `<Command>${second}</Command>\n`);
  writeInstalled(dataDir, { service, app: second });
  beginTrial(dataDir, second, previous);
  const log = join(scratchDir("schtasks-"), "asked.txt");
  const program = join(dirname(log), "schtasks");
  writeFileSync(program, `#!/bin/sh\necho "$*" >> '${log}'\n`, { mode: 0o755 });
  const schtasks = Object.assign(async () => ({ ok: true, output: "" }), { program }) as Schtasks;
  const context: BackgroundContext = {
    flavor: "release",
    dataDir,
    homeDir: scratchDir("windows-home-"),
    uid: 1000,
    schtasks,
    account: "PC\\builder",
    copies,
  };
  const asked = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);
  return { dataDir, first, second, service, previous, background: { context, env: {} }, asked };
}

describe("a Windows PC's copy still on trial when its run starts again", () => {
  it("starts the watcher anew, which goes back to the first copy when the new one never reaches the home", async () => {
    const at = await onTrial();
    await settleWindowsCopies(at.dataDir, at.background, { trialSeconds: 1 });
    await expect.poll(() => readWentBack(at.dataDir), { timeout: 15_000 }).toBe(true);
    expect(trialInProgress(at.dataDir)).toBe(false);
    expect(readInstalled(at.dataDir).app).toBe(at.first);
    expect(readFileSync(at.service.file, "utf8")).toBe(`<Command>${at.first}</Command>\n`);
    await expect.poll(() => existsSync(dirname(at.second)), { timeout: 15_000 }).toBe(false);
    expect(existsSync(at.first)).toBe(true);
    await expect.poll(at.asked, { timeout: 15_000 }).toEqual([
      // Turned off first, so Task Scheduler starts no copy while it is put back.
      `/Change /TN ${LABEL} /DISABLE`,
      `/Create /TN ${LABEL} /XML ${at.service.file} /F`,
      `/Run /TN ${LABEL}`,
    ]);
  }, 30_000);

  it("registers the work's task anew from the file put back, and starts it, when putting the rest back fails", async () => {
    const at = await onTrial();
    // Review INF-12312's F1 and F15: a watcher that stops part way after its
    // pause must not leave the PC's work turned off, nor on the task Task
    // Scheduler still holds for the new copy once the first copy's file is back.
    const saved = join(at.previous, "1-installed.json");
    chmodSync(saved, 0o000);
    try {
      await settleWindowsCopies(at.dataDir, at.background, { trialSeconds: 1 });
      await expect
        .poll(at.asked, { timeout: 15_000 })
        .toEqual([
          `/Change /TN ${LABEL} /DISABLE`,
          `/Create /TN ${LABEL} /XML ${at.service.file} /F`,
          `/Run /TN ${LABEL}`,
        ]);
      expect(readFileSync(at.service.file, "utf8")).toBe(`<Command>${at.first}</Command>\n`);
      expect(readWentBack(at.dataDir)).toBe(false);
    } finally {
      chmodSync(saved, 0o644);
    }
  }, 30_000);

  it("starts nothing for a copy whose trial already ended, and lets the earlier copy go", async () => {
    const at = await onTrial();
    // The copy reached the home before its run started again.
    expect(endTrial(at.dataDir)).toBe(true);
    await settleWindowsCopies(at.dataDir, at.background, { trialSeconds: 1 });
    expect(existsSync(at.second)).toBe(true);
    expect(existsSync(dirname(at.first))).toBe(false);
    expect(at.asked()).toEqual([]);
    expect(readWentBack(at.dataDir)).toBe(false);
  });
});
