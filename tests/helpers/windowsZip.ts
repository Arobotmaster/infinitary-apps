/**
 * A Windows release's zip and Windows' own `tar.exe`, on the Mac or Linux
 * computer a test runs on: Python's own zip module packs and unpacks it,
 * since a Linux computer's GNU tar reads no zip.
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AccessAsk, AccessRun } from "../../src/core/storage/ownerOnly";
import { scratchDir } from "./scratchDirs";

/** A zip as a release publishes for Windows: `program` at its top, beside its resources. */
export function windowsZip(version: string, program = "Infinitary.exe"): string {
  const from = scratchDir("windows-zip-");
  writeFileSync(join(from, program), `Infinitary ${version}\n`);
  mkdirSync(join(from, "resources"));
  writeFileSync(join(from, "resources", "app.asar"), "app\n");
  const zip = join(scratchDir("windows-zip-out-"), `Infinitary-${version}-windows-x64.zip`);
  execFileSync("python3", ["-m", "zipfile", "-c", zip, program, "resources"], { cwd: from });
  return zip;
}

/** Stands in for `tar.exe -xf <zip> -C <folder>`, exiting non-zero on a zip it cannot read. */
export function zipTar(): string {
  const tar = join(scratchDir("windows-tar-"), "tar");
  writeFileSync(tar, '#!/bin/sh\nexec python3 -m zipfile -e "$2" "$4"\n', { mode: 0o755 });
  return tar;
}

/** One Windows account's number in these tests. */
export const WINDOWS_USER = "S-1-5-21-1000";

/**
 * Windows' access lists for one account: every folder answers `sddl` until
 * a list is set on it, which takes when `settable`.
 */
export function accessLists(
  sddl = `O:${WINDOWS_USER}D:(A;OICI;FA;;;WD)`,
  settable = true,
): AccessRun {
  const lists = new Map<string, string>();
  return async (ask: AccessAsk) => {
    const set = ask.set.map(({ path, sddl: next }) => {
      if (settable) lists.set(path, `O:${WINDOWS_USER}${next}`);
      return { path, error: settable ? null : "Access is denied." };
    });
    return {
      user: WINDOWS_USER,
      set,
      read: ask.read.map((path) => ({ path, sddl: lists.get(path) ?? sddl, error: null })),
    };
  };
}
