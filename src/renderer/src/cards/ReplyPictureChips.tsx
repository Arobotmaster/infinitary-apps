import type React from "react";
import { type ImageAttachment, WaitingPictures } from "../design";

/**
 * The pictures waiting in a reply's field: a card's reply and the Crewmate tab's box draw the
 * message box's own waiting-picture chips (`WaitingPictures`), which open each picture large.
 */
export function ReplyPictureChips({
  images,
  sending,
  onRemove,
  box,
  field,
  inRow = false,
}: {
  images: readonly ImageAttachment[];
  /** Drawn inside a row that already holds file chips, so pictures and files share one line. */
  inRow?: boolean;
  /** While the line leaves, nothing comes out of it. */
  sending: boolean;
  onRemove: (id: string) => void;
  /** The reply's box, which the peek sits above and clear of. */
  box: React.RefObject<HTMLElement | null>;
  /** The reply's field, which takes the focus when the viewer's last picture is removed. */
  field: React.RefObject<HTMLElement | null>;
}) {
  if (images.length === 0) return null;
  const chips = (
    <WaitingPictures
      images={images}
      marker="data-card-reply-picture"
      box={box}
      field={field}
      sending={sending}
      onRemove={onRemove}
    />
  );
  if (inRow) return chips;
  return <div style={{ display: "flex", gap: "var(--space-2)", overflowX: "auto" }}>{chips}</div>;
}
