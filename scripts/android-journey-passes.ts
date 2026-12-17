import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export function readAndroidJourneyPasses(path: string): Set<string> {
  try {
    const { passed } = JSON.parse(readFileSync(path, "utf8")) as { passed?: unknown };
    if (Array.isArray(passed) && passed.every((name) => typeof name === "string")) return new Set(passed);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Set();
  }
  console.warn("The Android journey pass record is unreadable; run the full selection.");
  return new Set();
}

export function keepAndroidJourneyPass(path: string, passed: Set<string>, testClass: string, code: number): void {
  if (code !== 0) return;
  passed.add(testClass);
  try {
    mkdirSync(dirname(path), { recursive: true });
    // A cancelled runner must leave either the previous complete record or the new complete record.
    writeFileSync(`${path}.tmp`, `${JSON.stringify({ passed: [...passed] })}\n`);
    renameSync(`${path}.tmp`, path);
  } catch (error) {
    console.warn("Could not retain Android journey passes for a rerun:", error);
  }
}

export function androidJourneysLeft(classes: readonly string[], path: string): string[] {
  const passed = readAndroidJourneyPasses(path);
  return classes.filter((name) => !passed.has(name));
}

if (process.argv[1] === import.meta.filename) {
  const [, , selection, path] = process.argv;
  if (!selection || !path) throw new Error("usage: node scripts/android-journey-passes.ts <classes> <pass-record>");
  const classes = selection.split(",");
  const remaining = androidJourneysLeft(classes, path);
  console.log(`Android journeys: ${classes.length - remaining.length} already passed; ${remaining.length} left.`);
  const output = process.env.GITHUB_OUTPUT;
  if (!output) throw new Error("GITHUB_OUTPUT is required to select the remaining Android journeys");
  appendFileSync(output, `classes=${remaining.join(",")}\n`);
}
