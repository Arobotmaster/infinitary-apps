import type { ChosenFile } from "@shared/attachments";
import * as m from "@shared/i18n/messages.generated";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import {
  WAITING_PICTURES_CARD as CARD_ID,
  WAITING_PICTURES_CARD_TITLE as CARD_TITLE,
  WAITING_PICTURES_TASK as TASK_ID,
} from "../fixtures/waitingPictures";
import { fakeBridge } from "./bridge";
import { seededHome, subscribed } from "./freshHome";
import { messageBox, messageBoxLocator, pasteText } from "./prompt";
import { inShown, stageAtRest } from "./stack";
import { openSize, openWindow } from "./window";

/**
 * INF-14048 (the plan "see what is attached before sending", its long-paste part, which the
 * captain picked as "Pictures and long pastes, on the Mac"): a long paste's chip, and a text
 * file's, opens its exact text read-only over the window, with its name or first words, its lines
 * and its size; Remove from message takes it out, and Esc gives the focus back to the chip. Other
 * files do not open. The main message box, a card's reply row and the Crewmate tab box draw it.
 */

/** A 40-line test run's log as a terminal gives it: a tabbed stack, trailing spaces, marks and markup. */
const LOG = [
  "$ pnpm test --filter guide  ",
  "",
  ...Array.from(
    { length: 34 },
    (_, at) => ` ✓ src/pages/section-${at + 1}.test.tsx (${at + 3} ms)`,
  ),
  " ✗ src/pages/settings.test.tsx",
  "\tExpected <h1>Réglages</h1>, received <h1></h1>",
  "\t\tat render (src/pages/settings.tsx:88:14)",
  "Tests 1 failed | 34 passed",
].join("\n");

const CHECKLIST = "# Release checklist\r\n\r\n1. Run the checks.\r\n2. Tag the version.";

const reader = () => document.querySelector<HTMLElement>("[data-waiting-text]");
const readText = () => reader()?.querySelector("[data-log-text]")?.textContent;
const readName = () => reader()?.querySelector("[data-log-name]")?.textContent;
const readSize = () => reader()?.querySelector("[data-log-size]")?.textContent;
const openers = (scope: string) => [
  ...document.querySelectorAll<HTMLButtonElement>(`${scope} [data-waiting-text-open]`),
];
const removeInReader = () =>
  page.getByRole("button", { name: m.uiPictureViewerRemove(), exact: true });

test("a 40-line log's chip opens its whole text in every message box, Esc returns the focus to the chip, and Remove from message takes out that text alone", async () => {
  const home = subscribed(await seededHome());
  // The Crewmate tab re-reads its transcript each second, naming the revision it holds; this home
  // answers that re-read with the whole transcript, as one without held answers does (reads.ts).
  const transcript = home["inf:tasks:crewmate"] as (taskId: string) => unknown;
  home["inf:tasks:crewmate"] = ((taskId: string) =>
    transcript(taskId)) as (typeof home)["inf:tasks:crewmate"];
  const bridge = fakeBridge(home);
  bridge.answer("inf:cards:seen-update", { ok: true });
  const chosen: ChosenFile[] = [
    { kind: "text", name: "release-checklist.md", data: new TextEncoder().encode(CHECKLIST) },
    {
      kind: "file",
      name: "survey.pdf",
      data: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0xe2, 0, 1]),
    },
  ];
  bridge.answer("inf:files:choose", () => chosen);
  await openSize();
  await openWindow(bridge);
  await expect.poll(() => messageBox()?.disabled).toBe(false);
  const box = "[data-voice-input-shell]";
  expect(LOG.split("\n")).toHaveLength(40);
  pasteText(messageBox() as HTMLTextAreaElement, LOG);
  await expect.poll(() => openers(box).length).toBe(1);
  const paste = openers(box)[0] as HTMLButtonElement;
  expect(paste.getAttribute("aria-label")).toBe("Open $ pnpm test --filter guide");

  // Section: Enter on the chip, Space and a press each open the whole text, read-only, under the
  // first line's words with the chip's own lines and size; Esc closes it with the focus back on
  // the chip and the paste still waiting.
  for (const open of [
    () => userEvent.keyboard("{Enter}"),
    () => userEvent.keyboard(" "),
    () => userEvent.click(paste),
  ]) {
    paste.focus();
    await open();
    await expect.poll(readText).toBe(LOG);
    expect(reader()?.getAttribute("aria-label")).toBe("Text not sent yet");
    expect(readName()).toBe("$ pnpm test --filter guide");
    expect(readSize()).toBe("file · 40 lines · 2 KB");
    const text = reader()?.querySelector("[data-log-text]") as HTMLElement;
    expect(document.activeElement).toBe(text);
    await userEvent.keyboard("typed over it");
    expect(readText()).toBe(LOG);
    await userEvent.keyboard("{Escape}");
    await expect.poll(reader).toBeNull();
    expect(document.activeElement).toBe(paste);
    expect(openers(box)).toEqual([paste]);
    expect(messageBox()?.value).toBe("");
  }

  // Section: a text file opens under its own name with its lines and size; a PDF's chip has
  // nothing to press but Remove.
  await userEvent.click(page.getByRole("button", { name: m.fileAdd(), exact: true }));
  await expect.poll(() => openers(box).length).toBe(2);
  const pdf = document.querySelector(`${box} [data-voice-input-file]`) as HTMLElement;
  expect(pdf.textContent).toContain("survey.pdf");
  expect([...pdf.querySelectorAll("button")].map((button) => button.ariaLabel)).toEqual([
    "Remove survey.pdf",
  ]);
  const file = openers(box)[1] as HTMLButtonElement;
  await userEvent.click(file);
  await expect.poll(readName).toBe("release-checklist.md");
  expect(readSize()).toBe("4 lines · 62 B");
  expect(readText()?.split("\n")).toEqual([
    "# Release checklist",
    "",
    "1. Run the checks.",
    "2. Tag the version.",
  ]);

  // Section: Remove from message takes the text shown out of the message, leaves the rest, and
  // puts the focus in the message box.
  await userEvent.click(removeInReader());
  await expect.poll(reader).toBeNull();
  expect(openers(box)).toEqual([paste]);
  expect(pdf.isConnected).toBe(true);
  expect(document.activeElement).toBe(messageBox());

  // Section: having been read, the paste still sends exactly as the clipboard gave it.
  bridge.answer("inf:converse", { ok: true });
  await userEvent.click(messageBoxLocator());
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => bridge.requests("inf:converse").length).toBe(1);
  expect(JSON.stringify(bridge.requests("inf:converse")[0])).toContain(
    JSON.stringify(LOG).slice(1, -1),
  );

  // Section: a card's reply and the Crewmate tab's box open a long paste the same way; while the
  // reply leaves, Remove from message is off.
  const { useShellStore } = await import("../../src/renderer/src/app/store");
  await expect.element(page.getByRole("region", { name: CARD_TITLE, exact: true })).toBeVisible();
  const opensAndReturns = async (scope: string, field: HTMLElement) => {
    pasteText(field, LOG);
    await expect.poll(() => openers(scope).length).toBe(1);
    const opener = openers(scope)[0] as HTMLButtonElement;
    await userEvent.click(opener);
    await expect.poll(readText).toBe(LOG);
    await userEvent.keyboard("{Escape}");
    await expect.poll(reader).toBeNull();
    expect(document.activeElement).toBe(opener);
    return opener;
  };

  const inReply = `[data-card-reply="${CARD_ID}"]`;
  const replyField = inShown(inReply).querySelector("textarea") as HTMLTextAreaElement;
  const replyChip = await opensAndReturns(inReply, replyField);
  useShellStore.setState((s) => ({ sendingReplies: { ...s.sendingReplies, [CARD_ID]: true } }));
  await userEvent.click(replyChip);
  await expect.element(removeInReader()).toBeDisabled();
  await userEvent.keyboard("{Escape}");
  await expect.poll(reader).toBeNull();
  useShellStore.setState((s) => {
    const { [CARD_ID]: _sent, ...rest } = s.sendingReplies;
    return { sendingReplies: rest };
  });
  await userEvent.click(replyChip);
  await userEvent.click(removeInReader());
  await expect.poll(reader).toBeNull();
  expect(openers(inReply)).toHaveLength(0);
  expect(document.activeElement).toBe(replyField);
  expect(bridge.requests("inf:cards:reply")).toEqual([]);

  const inCrew = "[data-task-crewmate]";
  useShellStore.getState().openCrewmateView(TASK_ID);
  await expect.poll(() => document.querySelector(`${inCrew} textarea`)).not.toBeNull();
  await stageAtRest();
  await opensAndReturns(inCrew, document.querySelector(`${inCrew} textarea`) as HTMLElement);
  expect(bridge.requests("inf:task:steer")).toEqual([]);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
