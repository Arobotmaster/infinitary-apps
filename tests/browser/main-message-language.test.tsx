import type { InvokeResponse } from "@shared/ipc";
import { expect, test } from "vitest";
import { inLanguage } from "../../src/shared/i18n/current";
import * as m from "../../src/shared/i18n/messages.generated";
import { fakeBridge } from "./bridge";
import { freshHome, subscribed } from "./freshHome";
import { messageBox } from "./prompt";
import { openSize, openWindow } from "./window";

// INF-7259: the lost-focus fallback and F6's parts of the window found the
// main message by its English label, so with any other language saved, focus
// lost with no card left landed nowhere and F6 passed the main message by
// (docs/keyboard.md, "Where focus lands" and "Parts of the window").
const LANGUAGE = "de";

const inMainMessage = () =>
  document.activeElement !== null && document.activeElement === messageBox();

test("with German saved, lost focus lands in the main message and F6 reaches it", async () => {
  const fresh = subscribed(freshHome());
  const prefs = fresh["inf:shell:preferences"] as InvokeResponse<"inf:shell:preferences">;
  const bridge = fakeBridge({
    ...fresh,
    "inf:shell:preferences": { ...prefs, appearance: { ...prefs.appearance, language: LANGUAGE } },
  });
  await openSize();
  await openWindow(bridge);
  await expect.poll(() => messageBox()?.disabled).toBe(false);

  const label = inLanguage(LANGUAGE, () => m.uiVoiceTaskPrompt());
  // The German label must differ from the English, or this test could not see the defect.
  expect(label).not.toBe(inLanguage("en", () => m.uiVoiceTaskPrompt()));
  await expect.poll(() => messageBox()?.getAttribute("aria-label")).toBe(label);

  // Section: the control holding focus goes away with no card on screen, and focus lands in the main message.
  const control = document.createElement("button");
  control.textContent = "Focus landing fixture";
  document.body.append(control);
  control.focus();
  expect(document.activeElement).toBe(control);
  control.remove();
  await expect
    .poll(inMainMessage, { message: "focus lost with no card left lands in the main message" })
    .toBe(true);

  // Section: the main message is Home's last part, so F6 from it wraps to
  // another part and ⇧F6 from there comes back to it.
  bridge.push("inf:keyboard:command", { command: "regions.next" });
  await expect
    .poll(() => !inMainMessage() && document.activeElement !== document.body, {
      message: "F6 from the main message goes on to another part",
    })
    .toBe(true);
  bridge.push("inf:keyboard:command", { command: "regions.previous" });
  await expect
    .poll(inMainMessage, { message: "⇧F6 from the first part comes back to the main message" })
    .toBe(true);
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
