import { describe, expect, it } from "vitest";
import { MAC_UNIT_FILES } from "../scripts/mac-unit-tests.ts";
import { unitFiles } from "../scripts/unit-reach.ts";
import { macOnlyFiles, macOnlyGates } from "./lint/macUnitGates";

/**
 * Every Vitest case only a Mac runs sits in a file the Mac lane runs
 * (docs/principles.md, 2026-10-28: "A test runs on the Mac only when it needs
 * a Mac"; docs/testing.md, "Tests that need a Mac"). Linux skips such a case,
 * and the full check's Mac lane runs only the files `scripts/mac-unit-tests.ts`
 * lists, so a case behind a macOS-only gate in any other file runs nowhere in
 * CI. INF-2625's plan asks for this check before the devices piece moves
 * `remoteLogin.test.ts`'s macOS-only download cases into a file of their own.
 */

describe("Mac-only cases", () => {
  it("sit in files the Mac lane runs", () => {
    const listed = new Set<string>(MAC_UNIT_FILES);
    // Every file Vitest collects, and only files: a failed browser test leaves
    // its picture in a git-ignored folder named like its test file
    // (tests/browser/__screenshots__/<file>/), which a match by name alone
    // would hand to readFileSync, failing this check with EISDIR.
    const files = unitFiles(process.cwd());
    const unlisted = [...macOnlyFiles(files).keys()].filter((file) => !listed.has(file));
    expect(unlisted).toEqual([]);
  });

  it("read each gate as Linux and macOS see it", () => {
    const gates = (source: string) => macOnlyGates(source).map((gate) => gate.text.split("(")[0]);
    // The forms the project's own test files use, each read as it is written there.
    expect(
      gates(`describe.runIf(process.platform === "darwin")("a Mac's copy", () => {});`),
    ).toEqual(["describe.runIf"]);
    expect(gates(`it.skipIf(process.platform !== "darwin")("a Mac fact", () => {});`)).toEqual([
      "it.skipIf",
    ]);
    expect(
      gates(
        `const SSH_SERVER_AVAILABLE = sshServerAvailable();\n` +
          `describe.runIf(SSH_SERVER_AVAILABLE)("adding by its address", () => {});\n` +
          `describe.runIf(SSH_SERVER_AVAILABLE && process.platform === "darwin")("downloads", () => {});`,
      ),
    ).toEqual(["describe.runIf"]);
    expect(
      gates(
        `const onMacOS = process.platform === "darwin";\n` +
          `describe.skipIf(onMacOS)("off macOS", () => {});\n` +
          `describe.skipIf(!onMacOS)("signing opens the keychain", () => {});`,
      ),
    ).toEqual(["describe.skipIf"]);
    // A gate that only Windows or an opt-in decides runs on Linux too.
    expect(gates(`describe.skipIf(process.platform === "win32")("locks", () => {});`)).toEqual([]);
    expect(
      gates(
        `const enabled = process.env.KEYCHAIN === "1";\nit.runIf(enabled)("scratch", () => {});`,
      ),
    ).toEqual([]);
    expect(gates(`it.runIf(process.platform === "linux")("avahi", () => {});`)).toEqual([]);
  });
});
