import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { type Said, said } from "@shared/i18n/said";
import { z } from "zod";
import { writePrivate } from "../devices/identity";

/**
 * A move that put the first mate here and Activity has not said yet
 * (docs/devices.md, "The stop"): the arrive writes it in the data folder
 * before it starts the first mate, whose first start says it once.
 */
export const MOVED_TO_TELL_FILE = "moved-here.json";

const movedSchema = z.object({
  version: z.literal(1),
  /** The old home's own name. */
  from: z.string().min(1).max(160),
  /** Whether the first mate starts here at login, read as the arrive set it. */
  atLogin: z.boolean(),
});

export function keepMovedToTell(homeData: string, moved: { from: string; atLogin: boolean }): void {
  writePrivate(join(homeData, MOVED_TO_TELL_FILE), `${JSON.stringify({ version: 1, ...moved })}\n`);
}

/** The move was undone, or Activity said it. */
export function forgetMoved(homeData: string): void {
  rmSync(join(homeData, MOVED_TO_TELL_FILE), { force: true });
}

/** Activity's line for the move that put the first mate here, given this computer's name; null with none to say. */
export function movedToTell(homeData: string): ((computer: string) => Said) | null {
  const path = join(homeData, MOVED_TO_TELL_FILE);
  if (!existsSync(path)) return null;
  let moved: z.infer<typeof movedSchema>;
  try {
    moved = movedSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return null;
  }
  const { from, atLogin } = moved;
  return (computer) =>
    said(atLogin ? "devicesMovedAtLogin" : "devicesMovedNotAtLogin", { from, computer });
}
