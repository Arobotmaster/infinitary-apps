import { fileSizeWords } from "@shared/attachments";
import { parseCardLogFileName } from "@shared/cardPictures";
import * as m from "@shared/i18n/messages.generated";
import { useEffect, useState } from "react";
import { TextReader } from "./TextReader";

/**
 * Where a kept proof log is read (INF-3887): the picture viewer's twin for
 * text. A merge card names each log by one line, its name and size, and a
 * press on it opens the log here, over the whole window, as a picture opens
 * in the picture viewer - so the card never holds the log's text. Every rule
 * here is the design skill's `components/cards/PictureViewer.prompt.md`, "A
 * proof log".
 *
 * `TextReader` draws it; this asks the computer that keeps the log for its
 * text. `onClose` is called once the reader is gone, and the caller returns
 * focus to what opened it.
 */

/** A kept proof log the reader opens: the host's served copy, its name and its size. */
export type ViewerLog = {
  /** The log's address on the card (`isReadableLogSource`). */
  src: string;
  /** The words of the line that opened it. */
  name: string;
  /** The size the card wrote; the reader shows what it read once it has. */
  bytes: number;
};

export type LogReaderProps = {
  /** The card's title: the dialog names the card. */
  title: string;
  log: ViewerLog;
  onClose: () => void;
  /** How the log's text is read; by default asked of the computer that keeps it. */
  read?: (src: string) => Promise<string>;
};

async function readKept(src: string): Promise<string> {
  const log = parseCardLogFileName(src.slice(src.lastIndexOf("/") + 1));
  if (!log) throw new Error("Not a kept log's address.");
  const { data } = await window.infinitary.cards.log(log.fileName);
  return new TextDecoder().decode(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)));
}

type Reading =
  | { state: "reading" }
  | { state: "read"; text: string; bytes: number }
  | { state: "unreadable" };

export function LogReader({ title, log, onClose, read = readKept }: LogReaderProps) {
  const [reading, setReading] = useState<Reading>({ state: "reading" });

  useEffect(() => {
    let current = true;
    read(log.src).then(
      (text) => {
        if (current)
          setReading({ state: "read", text, bytes: new TextEncoder().encode(text).length });
      },
      () => {
        if (current) setReading({ state: "unreadable" });
      },
    );
    return () => {
      current = false;
    };
  }, [log.src, read]);

  return (
    <TextReader
      label={m.uiLogReaderFrom({ title })}
      marker="data-log-reader"
      name={log.name}
      size={fileSizeWords(reading.state === "read" ? reading.bytes : log.bytes)}
      content={
        reading.state === "read"
          ? { text: reading.text }
          : {
              state: reading.state,
              words:
                reading.state === "reading" ? m.uiLogReaderReading() : m.uiLogReaderUnreadable(),
            }
      }
      closeLabel={m.uiLogReaderClose()}
      onClose={() => onClose()}
    />
  );
}
