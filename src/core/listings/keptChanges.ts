import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { cutText } from "@shared/textCut";
import { CHANGE_WORDS_MAX, fileIn, type ItemPlace, isStamped, withoutStamp } from "./ownCopy";
import type { KeptChange } from "./sharedCopyStore";

/**
 * Holds a change the person kept to themself back from a new version
 * (docs/listing-share.md, "Linked copies"): a drafted file may not carry a
 * line that change brought and the shared copy still lacks.
 */

/** Shorter lines, such as a closing bracket, say nothing about where they came from. */
const TELLING_CHARS = 4;

const lines = (text = ""): Set<string> => new Set(text.split("\n").map((line) => line.trim()));

/** Lines a refusal quotes from one file before it only counts the rest. */
const KEPT_LINES_SHOWN = 5;

/** A kept change a draft would publish, with the lines of it each file holds. */
export type HeldChange = { change: KeptChange; files: { path: string; lines: string[] }[] };

/** Each kept change a draft would publish. */
export async function keptInDraft(
  place: ItemPlace,
  kept: readonly KeptChange[],
  draftFolder: string,
  /** One file as the shared copy has it now. */
  shared: (path: string) => Promise<string | undefined>,
): Promise<HeldChange[]> {
  const found: HeldChange[] = [];
  for (const change of kept) {
    const files: HeldChange["files"] = [];
    for (const path of change.files) {
      const drafted = await readFile(join(draftFolder, path), "utf8").catch(() => undefined);
      if (drafted === undefined) continue;
      const was = lines(await fileIn(place, change.from, path));
      const plain = (text: string) => (isStamped(place.kind, path) ? withoutStamp(text) : text);
      const out = lines(plain((await shared(path)) ?? ""));
      const goes = lines(plain(drafted));
      const brought = [...lines(await fileIn(place, change.to, path))].filter(
        (line) => line.length >= TELLING_CHARS && !was.has(line) && !out.has(line),
      );
      const held = brought.filter((line) => goes.has(line));
      if (held.length > 0) files.push({ path, lines: held });
    }
    if (files.length > 0) found.push({ change, files });
  }
  return found;
}

/** One file's held lines, as a refusal quotes them. */
export function heldLines({ path, lines }: HeldChange["files"][number]): string {
  const shown = lines
    .slice(0, KEPT_LINES_SHOWN)
    .map((line) => JSON.stringify(cutText(line, CHANGE_WORDS_MAX)));
  const more = lines.length - shown.length;
  // i18n-exempt: served to the crewmate as the share command's refusal
  return `${path}: ${shown.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}
