import { dirname, join } from "node:path";
import { readInstalled, readInstalledAt } from "./background";
import { openTrialOf, savedFiles, trialInProgress } from "./updateTrial";

/**
 * Whether an update of the work in `dataDir` is on trial whose way back is
 * not another copy of its own: the first copy's trial, which goes back to
 * the installed app (docs/helper.md, "A Windows PC's own copy", step 4).
 * Every copy of one work sits in one folder, so the record that update set
 * aside names a program outside the folder of the copy on trial. A trial
 * whose record cannot be read, or whose claim is taken, counts as one.
 *
 * It lives apart from `update.ts` because the update checker reads it, and
 * whatever bundles the checker must not load `update.ts`'s imports, which
 * read the build's contract changes from disk as they load.
 */
export function firstCopyOnTrial(dataDir: string): boolean {
  if (!trialInProgress(dataDir)) return false;
  const open = openTrialOf(dataDir);
  const service = readInstalled(dataDir).service;
  if (!open || !service) return true;
  // Set aside in this order by the update that kept the copy (`keepWindows`).
  const record = savedFiles(open.previous, [service.file, join(dataDir, "installed.json")])[1];
  const before = record ? readInstalledAt(record.from).app : null;
  if (!before) return true;
  return dirname(dirname(before)).toLowerCase() !== dirname(dirname(open.app)).toLowerCase();
}
