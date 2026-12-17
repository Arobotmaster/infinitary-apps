/**
 * Creates the AVD for one emulator shape before the emulator starts (docs/testing.md, "The Android check on request"):
 *
 *   node scripts/android-emulator.ts <shape>
 *
 * The journeys job's earlier step has installed the system image (scripts/android-sdk-install.ts). This has avdmanager
 * write the AVD from the shape's device definition or with no definition, and sets the memory, screen and refresh rate in
 * its `config.ini` (scripts/android-devices.ts). android.yml then starts that AVD with
 * `reactivecircus/android-emulator-runner`, which keeps an AVD that already exists. The `compact` shape has no AVD here:
 * the action makes its own default one.
 *
 * The last lines print the device definitions avdmanager knows and the AVD's final `config.ini`, so a run's log shows the
 * foldable profile the installed emulator carries.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  ANDROID_SHAPE_SPECS,
  ANDROID_TIERS,
  type AndroidTier,
  avdName,
  avdSettings,
  patchConfig,
  SYSTEM_IMAGE,
} from "./android-devices.ts";

function sdkTool(name: string): string {
  const root = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
  if (!root) throw new Error("ANDROID_HOME names no Android SDK");
  return join(root, "cmdline-tools/latest/bin", name);
}

function run(program: string, args: string[], input?: string): string {
  return execFileSync(program, args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "inherit"] });
}

function main() {
  const shape = process.argv[2] as AndroidTier | undefined;
  if (!shape || !ANDROID_TIERS.includes(shape)) throw new Error(`usage: node scripts/android-emulator.ts <${ANDROID_TIERS.join("|")}>`);
  const spec = ANDROID_SHAPE_SPECS[shape];
  console.log(`Shape ${shape}: ${spec.stands}`);
  const known = run(sdkTool("avdmanager"), ["list", "device", "-c"]).split("\n").filter(Boolean);
  console.log(`Device definitions: ${known.join(" ")}`);
  if (spec.profile && !known.includes(spec.profile)) throw new Error(`avdmanager has no device definition ${spec.profile}`);
  const name = avdName(shape);
  run(sdkTool("avdmanager"), ["create", "avd", "--force", "-n", name, "-k", SYSTEM_IMAGE, ...(spec.profile ? ["-d", spec.profile] : [])], "no\n");
  // avdmanager says where it wrote the AVD; the folder depends on ANDROID_AVD_HOME, ANDROID_USER_HOME and the runner's HOME.
  const listed = run(sdkTool("avdmanager"), ["list", "avd"]);
  const where = new RegExp(`Name: ${name}\\n(?:[^\\n]*\\n)*?\\s+Path: ([^\\n]+)`).exec(listed)?.[1]?.trim();
  if (!where) throw new Error(`avdmanager lists no AVD named ${name}:\n${listed}`);
  const path = join(where, "config.ini");
  writeFileSync(path, patchConfig(readFileSync(path, "utf8"), avdSettings(shape)));
  console.log(`${path}:\n${readFileSync(path, "utf8")}`);
}

if (process.argv[1] === import.meta.filename) main();
