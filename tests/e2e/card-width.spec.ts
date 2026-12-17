import { expect, type Locator, type Page, test } from "@playwright/test";
import { cardBody, cardBodyElement } from "./frames";
import { type LaunchedApp, launchApp } from "./launch";
import { minimumWindowSize, overflows, type Rect, resizeWindow, settled, within } from "./layout";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import { atRest, dockBody, dockTitle, expandDock } from "./rails";
import { CARD_WIDTH_PROMPT_MARKER, cardWidths, WIDTH_CARD_TITLES } from "./scenarios/cardWidths";
import { cardSurface, pager, showCard, shownCard } from "./stack";
import { pressKey, pressWindowKey, typeInto } from "./windowKeys";

/**
 * Real crewmate emits through the mock provider and the host's width rule:
 * wide content stays reachable whole, and a card that folds the docks gives
 * them back on the edge tab, with the Tasks dock's own frame putting it on
 * its rail; a panel asked into sight, such as Find a task's Tasks search,
 * comes back the same way. The captain's drag is `tests/browser/card-width.test.tsx`'s; the
 * widths themselves are `cardGeometry.test.ts`'s.
 */

let launched: LaunchedApp;

async function boxOf(locator: Locator): Promise<Rect> {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`${locator} has no box`);
  return box;
}

const body = (page: Page, title: string) => cardBody(page, title);

test.beforeAll(async () => {
  launched = await launchApp({ scenarios: [cardWidths], withMockProvider: true });
  const { page } = launched;
  const input = promptInput(page);
  await input.click();
  await input.fill(`${SPAWN_PROMPT_MARKER} ${CARD_WIDTH_PROMPT_MARKER}`);
  await input.press("Enter");
  await expect(pager(page, 4)).toBeVisible({ timeout: 30_000 });
  await expandDock(page, "activity");
  await expandDock(page, "now");
});

test.afterAll(async () => {
  await launched.close();
});

test("a wide card's table is reachable whole at the smallest window, and the rail tab gives the docks back", async () => {
  const { app, page } = launched;
  const original = await resizeWindow(app, page, await minimumWindowSize(app));
  try {
    await showCard(page, WIDTH_CARD_TITLES.wide);
    const frame = body(page, WIDTH_CARD_TITLES.wide);
    const table = frame.getByRole("table");
    await expect(table).toBeVisible();
    // No column of it is cut off: it lies inside the card's body, which has
    // no sideways scroll to hide a part behind.
    const boxes = await settled(page, async () => ({
      table: await boxOf(table),
      body: await boxOf(cardBodyElement(page, WIDTH_CARD_TITLES.wide)),
    }));
    expect(within(boxes.table, boxes.body)).toEqual([]);
    expect(await overflows(frame.locator(":root"))).toBe(0);
    // Returning to regular still cannot fit beside the docks here. Do not
    // offer an edge action that leaves the panels folded (FI3-530).
    await expect(page.locator("[data-rail-tab]")).toHaveCount(0);
    await showCard(page, WIDTH_CARD_TITLES.regular);
    await expect(page.locator("[data-rail-tab]")).toHaveCount(0);
  } finally {
    await resizeWindow(app, page, original);
  }

  await showCard(page, WIDTH_CARD_TITLES.full);
  await expect(page.locator('[data-rail-tab="left"]')).toBeVisible();
  await page.locator('[data-rail-tab="left"]').click();

  await expect(page.locator('[data-rail="left"]')).toBeVisible();
  await expect(page.locator('[data-rail="right"]')).toBeVisible();

  // Returning to the host width folds again. The other tab restores the
  // same panels, reached and activated by keyboard rather than pointer.
  await page.locator('[data-card-edge="left"]').dblclick();
  const leftTab = page.locator('[data-rail-tab="left"]');
  const rightTab = page.locator('[data-rail-tab="right"]');
  await expect(leftTab).toBeVisible();
  await pressKey(leftTab, "Tab");
  await expect(rightTab).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-rail="left"]')).toBeVisible();
  await expect(page.locator('[data-rail="right"]')).toBeVisible();
});

// INF-3707: Find a task opens the Tasks dock, and in the default window a
// wide card folded it away once its slide ended, taking the search's caret
// to the main message; the keyboard page promises the search in sight with
// the caret in it.
test("Find a task beside a wide card in the default window shows the Tasks search with its caret", async () => {
  const { app, page } = launched;
  const original = await resizeWindow(app, page, { width: 1200, height: 800 });
  const tasks = page.locator('[data-side-panel="now"]');
  const query = dockBody(page, "now").locator("[data-now-query]");
  const findTask = async () => {
    await pressWindowKey(app, "f", ["meta", "shift"]);
    await expect(query).toBeFocused();
    // The card makes its room, or the rail its fold, as the search takes
    // focus; once both stop, the panel is seen in the window, since a
    // frame's own page cannot tell that the rail around it hid.
    await atRest(page, cardSurface(page));
    await atRest(page, tasks);
    await expect(tasks).toBeVisible();
    await typeInto(query, "w");
    await expect(query).toHaveValue("w");
    await expect(shownCard(page, WIDTH_CARD_TITLES.wide)).toBeVisible();
    await query.fill("");
  };
  try {
    await showCard(page, WIDTH_CARD_TITLES.regular);
    for (const dock of ["activity", "now"] as const) {
      const panel = page.locator(`[data-side-panel="${dock}"]`);
      await panel.getByRole("button", { name: `Collapse ${dockTitle(dock)}` }).click();
      await expect(panel).toHaveAttribute("data-side-panel-collapsed", "");
    }
    await showCard(page, WIDTH_CARD_TITLES.wide);
    await findTask();

    // Back at its own width the card folds the open dock away; asking again
    // brings it back.
    await page.locator('[data-card-edge="left"]').dblclick();
    await expect(tasks).toBeHidden();
    await findTask();
  } finally {
    await resizeWindow(app, page, original);
  }
});
