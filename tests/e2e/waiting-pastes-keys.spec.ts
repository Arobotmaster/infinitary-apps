import { expect, test } from "@playwright/test";
import {
  composerTextNotSent,
  uiPictureViewerRemove,
} from "../../src/shared/i18n/messages.generated";
import { type LaunchedApp, launchApp } from "./launch";
import { promptInput } from "./prompt";
import { pressKey } from "./windowKeys";

/**
 * INF-14048 (the plan "see what is attached before sending", its long-paste part), by keys as
 * docs/keyboard.md asks of every feature: in the real window, Tab reaches a long paste's chip,
 * Enter and Space open its whole text over the window, the reading keys scroll it, Esc gives the
 * focus back to the chip with the paste still waiting, and Remove from message, reached by Tab,
 * takes it out and puts the focus in the message box. The text's exactness, a text file and the
 * other message boxes are the browser test's (tests/browser/waiting-pastes.test.tsx).
 */

/** A 200-line build log, longer than any window here shows at once. */
const LOG = Array.from(
  { length: 200 },
  (_, at) => `09:41:07 info  compiled src/pages/section-${at + 1}.tsx in ${at + 40} ms`,
).join("\n");

let launched: LaunchedApp;

test.beforeAll(async () => {
  launched = await launchApp({ withMockProvider: true });
});

test.afterAll(async () => {
  await launched.close();
});

test("a long paste opens, scrolls and comes out of the message from the keyboard", async () => {
  const { page } = launched;
  const prompt = promptInput(page);
  await expect(prompt).toBeEnabled();
  await prompt.evaluate((input, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    input.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  }, LOG);
  const chip = page.locator("[data-voice-input-paste] [data-waiting-text-open]");
  await expect(chip).toHaveCount(1);

  // Back from the field: Add files, the chip's Remove, then the chip.
  await pressKey(prompt, "Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(chip).toBeFocused();

  const reader = page.getByRole("dialog", { name: composerTextNotSent(), exact: true });
  const text = reader.locator("[data-log-text]");
  for (const key of ["Enter", " "]) {
    await pressKey(chip, key);
    await expect(reader).toBeVisible();
    await expect(text).toBeFocused();
    expect(await text.textContent()).toBe(LOG);
    await pressKey(text, "End");
    await expect
      .poll(() => text.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
      .toBeLessThan(2);
    await pressKey(text, "Escape");
    await expect(reader).toHaveCount(0);
    await expect(chip).toBeFocused();
  }

  await pressKey(chip, "Enter");
  await expect(text).toBeFocused();
  // The ring's first stop after the text: Remove from message heads the window's tools.
  await page.keyboard.press("Tab");
  const remove = reader.getByRole("button", { name: uiPictureViewerRemove(), exact: true });
  await expect(remove).toBeFocused();
  await pressKey(remove, "Enter");
  await expect(reader).toHaveCount(0);
  await expect(chip).toHaveCount(0);
  await expect(prompt).toBeFocused();
});
