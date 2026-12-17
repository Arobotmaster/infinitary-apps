import { expect, test } from "@playwright/test";
import {
  composerPicturePeekHint,
  composerPicturesNotSent,
} from "../../src/shared/i18n/messages.generated";
import { type LaunchedApp, launchApp } from "./launch";
import { pastePictures, promptInput } from "./prompt";
import { pressKey } from "./windowKeys";

/**
 * INF-14048 (the plan "see what is attached before sending", its Mac part), by keys as
 * docs/keyboard.md asks of every feature: in the real window, Tab reaches a waiting picture's
 * thumbnail and shows its peek, Enter opens it in the viewer titled Pictures not sent yet, the
 * arrows page the box's pictures, Esc gives the focus back to the thumbnail with every picture
 * still waiting, and Space opens it again. The mouse's rest and the viewer's Remove from message
 * are the browser test's (tests/browser/waiting-pictures.test.tsx).
 */

let launched: LaunchedApp;

test.beforeAll(async () => {
  launched = await launchApp({ withMockProvider: true });
});

test.afterAll(async () => {
  await launched.close();
});

test("a waiting picture opens from the keyboard and Esc gives the focus back to its thumbnail", async () => {
  const { page } = launched;
  const prompt = promptInput(page);
  await expect(prompt).toBeEnabled();
  await pastePictures(prompt, [{ name: "first.png" }, { name: "second.png" }]);
  const thumbs = page.locator("[data-voice-input-attachment] [data-waiting-picture-open]");
  await expect(thumbs).toHaveCount(2);
  await expect(thumbs.nth(1)).toHaveAccessibleName("Open second.png");

  // Back from the field: Add files, the second picture's Remove, then its thumbnail.
  await pressKey(prompt, "Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(thumbs.nth(1)).toBeFocused();
  const peek = page.locator("[data-waiting-picture-peek]");
  await expect(peek).toBeVisible();
  await expect(peek).toHaveText(`second.png${composerPicturePeekHint()}`);

  await pressKey(thumbs.nth(1), "Enter");
  const viewer = page.locator("[data-picture-viewer]");
  await expect(viewer).toBeVisible();
  await expect(peek).toHaveCount(0);
  await expect(viewer).toContainText(composerPicturesNotSent());
  const count = viewer.locator("[data-picture-count]");
  await expect(count).toHaveText("2 / 2");
  await pressKey(viewer, "ArrowLeft");
  await expect(count).toHaveText("1 / 2");
  await pressKey(viewer, "ArrowRight");
  await expect(count).toHaveText("2 / 2");
  await pressKey(viewer, "ArrowLeft");
  await expect(count).toHaveText("1 / 2");
  await pressKey(viewer, "Escape");
  await expect(viewer).toHaveCount(0);
  await expect(thumbs.nth(1)).toBeFocused();
  await expect(thumbs).toHaveCount(2);

  await pressKey(thumbs.nth(1), " ");
  await expect(viewer).toBeVisible();
  await expect(count).toHaveText("2 / 2");
  await pressKey(viewer, "Escape");
  await expect(viewer).toHaveCount(0);
  await expect(thumbs.nth(1)).toBeFocused();
  await expect(thumbs).toHaveCount(2);
});
