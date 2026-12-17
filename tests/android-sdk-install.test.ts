import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  EMULATOR_ACTION,
  EMULATOR_PACKAGES,
  installSdkPackages,
} from "../scripts/android-sdk-install.ts";
import { loadYamlFile } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

type Step = {
  id?: string;
  name?: string;
  if?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
};

// What sdkmanager printed when the emulator action's download of the system image arrived corrupt (android.yml run
// 49692494387, job 9 of 20); the emulator never booted and no journey ran. sdkmanager exits 1 on it.
const CORRUPT_DOWNLOAD =
  "Warning: An error occurred while preparing SDK package Google APIs Intel x86_64 Atom System Image: Error on ZipFile unknown archive.";

/**
 * A stand-in sdkmanager that records each call's arguments and, for its first `corrupt` calls, prints the corrupt
 * download's warning and exits 1 as the real one does; every later call installs and exits 0.
 */
function sdkmanager(corrupt: number): { path: string; calls: () => string[] } {
  const folder = scratchDir("android-sdk-install-");
  const path = join(folder, "sdkmanager");
  const calls = join(folder, "calls");
  writeFileSync(calls, "");
  writeFileSync(
    path,
    [
      "#!/bin/sh",
      `echo "$*" >> '${calls}'`,
      // Unquoted, so the shell drops the spaces macOS's wc pads its count with.
      `if [ $(wc -l < '${calls}') -le ${corrupt} ]; then echo '${CORRUPT_DOWNLOAD}'; exit 1; fi`,
      "",
    ].join("\n"),
  );
  chmodSync(path, 0o755);
  return { path, calls: () => readFileSync(calls, "utf8").split("\n").filter(Boolean) };
}

const IMAGE_AND_EMULATOR = ["emulator", "system-images;android-36;google_apis;x86_64"];

it("installs again after a corrupt download and goes on", async () => {
  const stand = sdkmanager(1);
  const lines: string[] = [];

  await installSdkPackages({
    sdkmanager: stand.path,
    packages: IMAGE_AND_EMULATOR,
    pauseMs: 0,
    log: (line) => lines.push(line),
  });

  expect(stand.calls()).toEqual([
    "--install emulator system-images;android-36;google_apis;x86_64 --channel=0",
    "--install emulator system-images;android-36;google_apis;x86_64 --channel=0",
  ]);
  expect(lines).toEqual(["sdkmanager exited with 1 on try 1 of 3; trying again in 0 s."]);
});

it("fails after its last try when every download arrives corrupt", async () => {
  const stand = sdkmanager(3);

  await expect(
    installSdkPackages({
      sdkmanager: stand.path,
      packages: IMAGE_AND_EMULATOR,
      pauseMs: 0,
      log: () => {},
    }),
  ).rejects.toThrow(
    "sdkmanager exited with 1 on each of its 3 tries to install emulator system-images;android-36;google_apis;x86_64",
  );
  expect(stand.calls()).toHaveLength(3);
});

it("installs the emulator action's packages before the action runs, whenever it runs", () => {
  const { jobs } = loadYamlFile(".github/workflows/android.yml") as {
    jobs: { journeys: { steps: Step[] } };
  };
  const steps = jobs.journeys.steps;
  const install = steps.findIndex((step) => step.run === "node scripts/android-sdk-install.ts");
  const avd = steps.findIndex((step) => step.name === "Make the emulator shape's AVD");
  const emulator = steps.findIndex((step) => step.id === "emulator");
  const action = steps[emulator];

  expect(install).toBeGreaterThan(-1);
  expect(install).toBeLessThan(avd);
  expect(avd).toBeLessThan(emulator);
  expect(steps[install]?.if).toBe(action?.if);
  // EMULATOR_PACKAGES copies this commit's install list; another commit may install other packages.
  expect(action?.uses, "read the new commit's src/sdk-installer.ts into EMULATOR_PACKAGES").toBe(
    EMULATOR_ACTION,
  );
  const level = action?.with?.["api-level"];
  expect(EMULATOR_PACKAGES).toContain(`platforms;android-${level}`);
  expect(EMULATOR_PACKAGES).toContain(
    `system-images;android-${level};${action?.with?.target};${action?.with?.arch}`,
  );
});
