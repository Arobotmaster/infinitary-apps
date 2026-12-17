import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { writePrivate } from "../devices/identity";
import { worktreeAdmin } from "./handOverCopies";
import { bringObjects, lacking, namedObjects } from "./handOverObjects";
import { MOVED_AWAY_DIR } from "./record";

/** In a move's folder of `moved-away/`, once the copies it handed over were looked at. */
export const COPIES_CHECKED_FILE = "copies-checked.json";

/**
 * Finishes hand-overs that left objects behind (docs/devices.md, "The work
 * already there"): a version before `carryNamed` re-linked copies without
 * them, so what each copy in the work folder names and its project lacks is
 * brought from the clones the hand-over set aside, or left in the work
 * folder for a copy still on one. Each hand-over is looked at once, at the
 * first mate's first start after it; a look that fails is taken again at the
 * next start.
 */
export async function repairHandedOver(
  homeData: string,
  log: (line: string) => void,
): Promise<void> {
  const away = join(homeData, MOVED_AWAY_DIR);
  const work = join(homeData, "work");
  const reposOf = (move: string) => join(away, move, "work", "repos");
  const moves = entries(away).filter(
    (move) => existsSync(reposOf(move)) && !existsSync(join(away, move, COPIES_CHECKED_FILE)),
  );
  if (!moves.length) return;
  const clones = [...moves.map(reposOf), join(work, "repos")].flatMap((repos) =>
    entries(repos).flatMap((name) =>
      // A clone is bare, or keeps its git folder in `.git`; anything else there is no repository.
      [join(repos, name), join(repos, name, ".git")].filter((dir) => existsSync(join(dir, "HEAD"))),
    ),
  );
  let failed = false;
  for (const id of entries(join(work, "worktrees"))) {
    const copy = join(work, "worktrees", id);
    const admin = worktreeAdmin(copy);
    if (!admin || !existsSync(admin)) continue;
    try {
      const missing = await lacking(copy, (await namedObjects(copy, admin)).all);
      if (!missing.length) continue;
      let left = missing;
      let unread: unknown;
      for (const clone of clones) {
        if (!left.length) break;
        // One clone that cannot be read, such as one cut short, hides none of the others.
        left = await bringObjects(copy, clone, left).catch((caught: unknown) => {
          unread ??= caught;
          return left;
        });
      }
      log(
        // i18n-exempt: a line of the log, never shown
        `brought ${missing.length - left.length} of the ${missing.length} object(s) the working copy of ${id} names and its project lacked`,
      );
      if (left.length && unread) throw unread;
    } catch (caught) {
      failed = true;
      // i18n-exempt: a line of the log, never shown
      log(`could not check what the working copy of ${id} names: ${String(caught)}`);
    }
  }
  if (failed) return;
  for (const move of moves)
    writePrivate(join(away, move, COPIES_CHECKED_FILE), `${JSON.stringify({ at: Date.now() })}\n`);
}

function entries(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}
