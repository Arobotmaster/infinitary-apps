import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { hostEnv } from "@core/hostEnv";
import { keepOwnerOnly } from "@core/storage/ownerOnly";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { readSignature } from "./windowsGitSetup";

/**
 * The app started from a PowerShell 7 terminal on Windows (docs/windows.md, "Windows PowerShell"):
 * PowerShell 7 hands every program it starts a module path that names its own module folders
 * first, and Windows' own PowerShell, started with that path, cannot load its Security module - so
 * an app that passed it on would refuse its data folder with "Infinitary could not check this
 * folder" and could not check Git for Windows' installer. Each case runs one of the app's calls
 * into that module under the real Windows PowerShell, with the module path PowerShell 7 itself
 * hands its children. It writes only throwaway folders under the runner account's temporary
 * folder, and runs only on Windows, in the Windows check's build job
 * (`.github/workflows/windows.yml`).
 */

/** What PowerShell 7 hands a program it starts: its module path, and where its own program is. */
function powerShell7(): { modulePath: string; program: string } {
  const read = spawnSync(
    "pwsh",
    [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "@{ modulePath = $env:PSModulePath; program = [Environment]::ProcessPath } | ConvertTo-Json -Compress",
    ],
    { encoding: "utf8", env: hostEnv() },
  );
  if (read.status !== 0) throw new Error(`PowerShell 7 did not answer: ${read.stderr}`);
  return JSON.parse(read.stdout) as { modulePath: string; program: string };
}

describe.runIf(process.platform === "win32")(
  "the app's Windows PowerShell, started from PowerShell 7",
  () => {
    let program = "";

    beforeAll(() => {
      const started = powerShell7();
      program = started.program;
      vi.stubEnv("PSModulePath", started.modulePath);
    });

    afterAll(() => {
      vi.unstubAllEnvs();
    });

    it("reads a new data folder's access list and keeps it to this account", async () => {
      const folder = join(scratchDir("infinitary-ps7-data-"), "data");
      const { kept } = await keepOwnerOnly([folder]);
      expect(kept).toEqual([{ kind: "owner-only", path: folder, changed: true }]);
    });

    it("reads the signature on a program Microsoft signed", async () => {
      const signature = await readSignature(hostEnv())(program);
      expect(signature?.status).toBe("Valid");
      expect(signature?.subject).toContain("O=Microsoft Corporation");
    });
  },
);
