import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { MAXIMIZE_LABEL } from "../../src/renderer/src/design/cards/cardSizeWords";
import { fakeBridge } from "./bridge";
import { seededHome } from "./freshHome";
import { bodyDrawn, inCardBody } from "./stack";
import { openWindow } from "./window";

const TITLE = "The phone check passed every card part on the iPhone";

const PARTS = [
  ["cards-revised-scroll", "testRevisedCardScrollsToItsChoices", "3 min 20 s"],
  ["cards-form", "testCardFormAnswersReachTheCrew", "2 min 41 s"],
  ["cards-top-bar", "testTopBarStaysOverTheCardBody", "1 min 58 s"],
];
const VERSION = "4c7e2a91d05b3f68e1a9c2d7b4f0e6a3c8d1b5f2";
// The test names and the version are code with no place to break, so however the other
// cells wrap, the table stays wider than the card at both sizes.
const row = ([part, test, longest]: string[]) =>
  `<tr><td><code>${part}</code></td><td><code>${test}</code></td><td>iPhone 16</td><td>iOS 27.1</td><td>3</td><td>${longest}</td><td><code>${VERSION}</code></td><td><code>phone-logs/${part}-iphone-attempt-1.log</code></td><td><code>phone-pictures/${part}/iphone-16-light.png</code></td></tr>`;
const BODY = `<p>Every card part passed three runs on the iPhone simulator.</p>
<table>
<thead><tr><th>Part</th><th>Test</th><th>Device</th><th>System</th><th>Runs</th><th>Longest run</th><th>Version</th><th>Log</th><th>Pictures</th></tr></thead>
<tbody>${PARTS.map(row).join("")}</tbody>
</table>
<p>Two parts stayed out of the run.</p>
<table>
<thead><tr><th>Part</th><th>Why</th></tr></thead>
<tbody><tr><td><code>homes</code></td><td>Reads no card</td></tr><tr><td><code>secrets</code></td><td>Reads no card</td></tr></tbody>
</table>`;

type Read = {
  frameWidth: number;
  pageOverflow: number;
  bodyStart: number;
  bodyEnd: number;
  wide: { left: number; right: number; inner: number; outer: number; lastCell: number };
  scrolled: { by: number; lastCellLeft: number; lastCellRight: number };
  narrow: { left: number; right: number; inner: number; outer: number; row: number };
};

function readTables(): Read {
  const root = document.documentElement;
  const body = document.body.getBoundingClientRect();
  const padding = getComputedStyle(document.body);
  const [wide, narrow] = [...document.querySelectorAll("table")] as [
    HTMLTableElement,
    HTMLTableElement,
  ];
  const lastCell = wide.querySelector("tbody tr td:last-child") as HTMLElement;
  const box = wide.getBoundingClientRect();
  const at = lastCell.getBoundingClientRect();
  wide.scrollLeft = wide.scrollWidth;
  const end = lastCell.getBoundingClientRect();
  const by = wide.scrollLeft;
  wide.scrollLeft = 0;
  const fit = narrow.getBoundingClientRect();
  return {
    frameWidth: root.clientWidth,
    pageOverflow: root.scrollWidth - root.clientWidth,
    bodyStart: body.left + Number.parseFloat(padding.paddingLeft),
    bodyEnd: body.right - Number.parseFloat(padding.paddingRight),
    wide: {
      left: box.left,
      right: box.right,
      inner: wide.scrollWidth,
      outer: wide.clientWidth,
      lastCell: at.right,
    },
    scrolled: { by, lastCellLeft: end.left, lastCellRight: end.right },
    narrow: {
      left: fit.left,
      right: fit.right,
      inner: narrow.scrollWidth,
      outer: narrow.clientWidth,
      row: (narrow.querySelector("tr") as HTMLElement).getBoundingClientRect().width,
    },
  };
}

// The card frame never scrolls sideways, so a table wider than it was cut off at the
// card's edge with no way to read its last columns. It scrolls sideways inside its own
// box instead, which stays inside the frame, and scrolling it to its end brings the
// last column into that box. A table that fits keeps its rows across its whole box.
function expectScrolls(read: Read): void {
  expect(read.pageOverflow).toBe(0);
  expect(read.wide.right).toBeLessThanOrEqual(read.frameWidth);
  expect(read.wide.inner).toBeGreaterThan(read.wide.outer);
  expect(read.wide.lastCell).toBeGreaterThan(read.wide.right);
  expect(read.scrolled.by).toBeGreaterThan(0);
  expect(read.scrolled.lastCellRight).toBeLessThanOrEqual(read.wide.right + 0.5);
  expect(read.scrolled.lastCellLeft).toBeGreaterThanOrEqual(read.wide.left);
  expect(read.narrow.inner).toBeLessThanOrEqual(read.narrow.outer);
  expect(read.narrow.row).toBeCloseTo(read.narrow.right - read.narrow.left, 0);
}

test("a table wider than the card scrolls sideways inside it at its usual and maximized size", async () => {
  const bridge = fakeBridge(await seededHome({ title: TITLE, body: BODY }));
  await page.viewport(1118, 737);
  await openWindow(bridge);
  await expect.element(page.getByRole("region", { name: TITLE, exact: true })).toBeVisible();
  await bodyDrawn(TITLE);

  const usual = await inCardBody(TITLE, readTables);
  expectScrolls(usual);
  // At the usual size both tables span the body, as a table did before it could scroll.
  for (const table of [usual.wide, usual.narrow]) {
    expect(table.left).toBeCloseTo(usual.bodyStart, 0);
    expect(table.right).toBeCloseTo(usual.bodyEnd, 0);
  }

  const button = page
    .getByRole("button", { name: MAXIMIZE_LABEL, exact: true })
    .query() as HTMLElement;
  button.focus();
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(() => document.querySelector("[data-card-layer][data-card-maximized]") !== null)
    .toBe(true);
  const maximized = await inCardBody(TITLE, readTables);
  expect(maximized.frameWidth).toBeGreaterThan(usual.frameWidth);
  expectScrolls(maximized);
  // Maximized, a table still reaches past the reading column into the room beside it.
  expect(maximized.wide.right - maximized.wide.left).toBeGreaterThan(
    maximized.bodyEnd - maximized.bodyStart,
  );
});
