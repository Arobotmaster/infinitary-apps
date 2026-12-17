import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ACTIVE_MARK_FILE, pacificDay } from "../../src/core/update/activeMark";

/**
 * Marks today in a data folder before a check opens an installed copy, or a
 * journey's stand-in for one, on it, as the copy itself does after its first
 * answered feed read. Its update check then carries no active mark that day,
 * so the download server counts nothing for the check (docs/sharing.md, "The
 * update check's active mark"); a fresh folder would count each launch as a
 * copy in use marking a new month.
 */
export function markActiveToday(dataDir: string, now: number = Date.now()): void {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(
    join(dataDir, ACTIVE_MARK_FILE),
    JSON.stringify({ schemaVersion: 1, ...pacificDay(now) }),
  );
}
