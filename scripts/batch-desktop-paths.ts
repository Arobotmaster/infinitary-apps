import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const phonePath = (path: string) => path.startsWith("android/") || path.startsWith("ios/");

export function skipsDesktopSweep(paths: readonly string[] | undefined): boolean {
  // main.yml excludes the phone trees but includes the shared font notice.
  // Every batch change also carries its release-note entry or exclusion.
  return (
    paths !== undefined &&
    paths.some(phonePath) &&
    paths.every(
      (path) =>
        (phonePath(path) && path !== "ios/Infinitary/InfinitaryApp/Fonts/Font-licenses.txt") ||
        path.startsWith("release-notes/changes/"),
    )
  );
}

function changedPaths(base: string): string[] | undefined {
  try {
    return execFileSync("git", ["diff", "--name-only", "--no-renames", "-z", base, "HEAD", "--"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
    })
      .split("\0")
      .filter(Boolean);
  } catch {
    return undefined;
  }
}

function main(): void {
  const { values } = parseArgs({ options: { base: { type: "string" } } });
  if (!values.base) throw new Error("usage: node scripts/batch-desktop-paths.ts --base <ref>");
  const paths = changedPaths(values.base);
  const skip = skipsDesktopSweep(paths);
  console.log(
    paths === undefined
      ? "Could not read the batch's changed paths; the desktop sweep runs."
      : skip
        ? "The batch changes only phone files and their release notes; the desktop sweep skips."
        : "The batch is not phone-only; the desktop sweep runs.",
  );
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `desktop-skip=${skip}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
