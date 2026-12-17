import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { redactObserveText } from "./observe/redact";

/**
 * A local record of one kind of event on this computer: one JSON line per
 * event, the newest `max` kept, read by a person or a crewmate looking into
 * what happened and never sent anywhere (docs/sharing.md, "What the app
 * reads and never sends"). Each record names its own closed line shape and
 * cleans any outside words it keeps with `keptText`.
 *
 * It is the file's one writer in this process: appends are serialized, a
 * write is whole (written beside and renamed over), and a line that cannot
 * be written is lost without failing what it records.
 */
export class KeptRecord<Line> {
  private writing: Promise<void> = Promise.resolve();

  constructor(
    readonly path: string,
    private readonly max: number,
  ) {}

  append(line: Line): Promise<void> {
    const next = this.writing.then(async () => {
      try {
        const kept = [...(await this.existing()), JSON.stringify(line)].slice(-this.max);
        // The data folder of a computer that runs work keeps its folders 0700
        // and its files 0600 (docs/helper.md); a record does too everywhere.
        await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
        const beside = `${this.path}.writing`;
        await writeFile(beside, kept.map((each) => `${each}\n`).join(""), {
          encoding: "utf8",
          mode: 0o600,
        });
        await rename(beside, this.path);
      } catch {
        // A line that cannot be written is lost; what it records stands.
      }
    });
    this.writing = next;
    return next;
  }

  /** The kept lines, oldest first, every append before it included; a torn or foreign line is skipped. */
  async read(): Promise<Line[]> {
    await this.writing;
    return (await this.existing()).flatMap((each) => {
      try {
        return [JSON.parse(each) as Line];
      } catch {
        return [];
      }
    });
  }

  private async existing(): Promise<string[]> {
    const text = await readFile(this.path, "utf8").catch(() => "");
    return text.split("\n").filter((each) => each.trim() !== "");
  }
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;

/** Outside words made fit to keep: secrets redacted, no email address, one line, at most `chars`. */
export function keptText(text: string, chars: number): string {
  const one = redactObserveText(text).replace(EMAIL, "[email]").replace(/\s+/g, " ").trim();
  return one.length > chars ? `${one.slice(0, chars - 1)}…` : one;
}
