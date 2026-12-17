import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Core } from "@core/index";
import { crewmateCardPicturesDir } from "@core/paths";
import { keepContentFile } from "@core/pi/cardImages";
import { seedTask } from "@core/tasks/seedTask";
import { cardTypefaceFileName, cardTypefaceUrl } from "@shared/cardPictures";
import { projectFontBytes } from "./fontFixture";

/**
 * INF-14156: a crewmate's decision with a required question and its note,
 * each body set in the project's own typeface, kept under the name and
 * address an emit gives it (docs/card-authoring.md, "Fonts by reference");
 * the emit's own font check needs a font engine the test home lacks. A
 * phone draws such a body only once its font has loaded, so a part that
 * holds `inf:cards:typeface` holds both bodies undrawn. Answers each card's
 * title, the decision's choices' ids and the note's line.
 */
export async function raiseLateFontCards(core: Core, clear: (core: Core) => Promise<void>) {
  await clear(core);
  const task = seedTask(core.services.tasks, {
    id: "phone-late-font",
    title: "Survey the north wall",
    status: "idle",
    shape: { kind: "research", deliverable: "answer" },
  });
  const font = projectFontBytes();
  const id = `${task.id}-${createHash("sha256").update(font).digest("hex").slice(0, 32)}`;
  const dir = crewmateCardPicturesDir(core.paths, task.id);
  mkdirSync(dir, { recursive: true });
  keepContentFile(join(dir, cardTypefaceFileName(id, "woff2")), font);
  const face = `<style>@font-face{font-family:"Harbour Face";font-weight:300 700;src:url("${cardTypefaceUrl(id, "woff2")}") format("woff2")}p,legend,label{font-family:"Harbour Face",sans-serif}</style>`;
  const cards = core.services.supervisor.cards;
  const decision = "Send the north wall survey";
  cards.emitCrewmateCard(
    task.id,
    {
      id: "late-font-decision",
      title: decision,
      actions: [
        { id: "send", label: "Send the survey", default: true },
        { id: "wait", label: "Not now" },
      ],
      body: `${face}<p>The survey of the north wall is ready to send.</p>
        <fieldset data-inf-options-only><legend>Who reads the survey?</legend>
        <label><input type="radio" name="reader" required value="crew" data-inf-recommended> The crew</label>
        <label><input type="radio" name="reader" required value="office"> The harbour office</label></fieldset>`,
    },
    task.title,
    "Opus 5.5",
  );
  const note = "The tide gauge reads again";
  const line = "The gauge on the north wall reads the tide again after its battery change.";
  cards.emitCrewmateCard(
    task.id,
    {
      id: "late-font-note",
      title: note,
      actions: [],
      body: `${face}<p>${line}</p>`,
    },
    task.title,
    "Opus 5.5",
  );
  cards.closeOut({ kind: "crewmate", taskId: task.id }, "idle");
  cards.flushBroadcast();
  return { decision, note, line, actions: ["send", "wait"] };
}
