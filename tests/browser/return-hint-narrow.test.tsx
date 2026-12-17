import { inLanguage } from "@shared/i18n/current";
import { isPseudoLanguage } from "@shared/i18n/languages";
import * as m from "@shared/i18n/messages.generated";
import { CATALOG_LANGUAGES } from "@shared/i18n/messages.generated";
import { presetKeymap } from "@shared/keymap";
import { PLATFORM_ATTRIBUTE } from "@shared/platform";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { InstalledKeymap } from "../../src/main/keyboard";
import { PROMPT_MIN_WIDTH } from "../../src/renderer/src/app/promptGeometry";
import { useShellStore } from "../../src/renderer/src/app/store";
import { fakeBridge } from "./bridge";
import { freshHome, subscribed } from "./freshHome";
import { messageBox } from "./prompt";
import { openSize, openWindow } from "./window";

/**
 * A narrow message box "shows the shorter form rather than cutting the hint
 * off mid-sentence" (docs/composer.md, "Growth and reflow"), in every
 * language the app ships. Emacs's Ctrl+X m on a Ctrl keyboard is the
 * longest key a preset gives Go to the main message.
 */
const KEY = "Ctrl+X m";

test("at the narrowest box, every language's return hint names Emacs's Ctrl+X m whole on its one line", async () => {
  document.documentElement.setAttribute(PLATFORM_ATTRIBUTE, "linux");
  const keymap = new InstalledKeymap(
    {
      keymap: () => ({ saved: presetKeymap("emacs"), unreadable: false }),
      setKeymap: () => {},
      subscribe: () => () => {},
    },
    "ctrl",
  );
  const bridge = fakeBridge(subscribed(freshHome()));
  bridge.answer("inf:keyboard:keymap", () => keymap.current());
  bridge.answer("inf:keyboard:panels", (panels) => keymap.setPanels(panels));
  await openSize();
  await openWindow(bridge);
  await expect.poll(() => messageBox() !== null).toBe(true);
  const space = Number.parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue("--space-4"),
  );
  await page.viewport(PROMPT_MIN_WIDTH + 2 * space, 800);
  const dock = document.querySelector<HTMLElement>("[data-prompt-dock]");
  await expect.poll(() => dock?.getBoundingClientRect().width).toBe(PROMPT_MIN_WIDTH);

  const shown: { language: string; hint: string; width: number; room: number }[] = [];
  for (const language of CATALOG_LANGUAGES.filter((tag) => !isPseudoLanguage(tag))) {
    const forms = inLanguage(language, () => [
      m.shellPromptReturnToMessage({ key: KEY }),
      m.shellPromptReturnToMessageShort({ key: KEY }),
      m.shellPromptReturnToMessageShortest({ key: KEY }),
      m.shellPromptMessageFirstMate(),
    ]);
    useShellStore.setState({ language });
    await expect.poll(() => document.documentElement.lang).toBe(language);
    // Escape leaves the empty box for the stage, where a typed letter runs a command.
    messageBox()?.focus();
    await userEvent.keyboard("{Escape}");
    await expect
      .poll(() => document.activeElement !== messageBox() && forms.includes(hint()))
      .toBe(true);
    shown.push({ language, hint: hint(), ...measured() });
  }
  expect(shown.filter(({ hint, width, room }) => !hint.includes(KEY) || width > room)).toEqual([]);
});

function hint(): string {
  return messageBox()?.placeholder ?? "";
}

/** The hint's width in the field's own font, beside the room its one line has inside the padding. */
function measured(): { width: number; room: number } {
  const field = messageBox();
  const context = document.createElement("canvas").getContext("2d");
  if (!field || !context) throw new Error("No message box or canvas to measure the hint with");
  const style = getComputedStyle(field);
  context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  return {
    width: context.measureText(field.placeholder).width,
    room:
      field.clientWidth -
      Number.parseFloat(style.paddingLeft) -
      Number.parseFloat(style.paddingRight),
  };
}
