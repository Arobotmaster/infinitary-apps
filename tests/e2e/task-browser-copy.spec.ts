import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { type ElectronApplication, expect, type Page, test } from "@playwright/test";
import type { TaskDetail } from "@shared/tasks";
import { RETURN_CONTROL_LABEL, TAKE_CONTROL_LABEL } from "../../src/shared/taskBrowser";
import { launchApp } from "./launch";
import { atRest, resizeWindow } from "./layout";
import { SPAWN_PROMPT_MARKER } from "./mockProvider";
import { promptInput } from "./prompt";
import { expandDock, expectRecordBody, pressRow, recordCard, taskFact } from "./rails";
import { TASK_BROWSER_TAKE_MARKER, taskBrowserJourneys } from "./scenarios/taskBrowserJourneys";
import { closeSite, onPage, stopTaskBrowsers, browserView as view } from "./taskBrowser";

/**
 * Copying from a task's browser while the captain holds it
 * (docs/task-browser.md, "Copy"), on the built-in engine. The captain's
 * words: "currently i can't copy some text from within a task browser to my
 * desktop. we should fix this". INF-7386 found a drag on the view selected
 * nothing, a site's copy button was refused the clipboard, and a right click
 * showed no menu.
 *
 * The promised result: a drag on the view's picture selects the page's
 * words; a right click on them opens the window's own Copy, Paste and Select
 * all, whose pick reaches the page; and a site may write the clipboard once
 * the captain's press reaches it, until Return control takes that back. A
 * site's copy command, refused on the crewmate's click, runs on the
 * captain's press, in a page the captain reloaded too: INF-7386 found a
 * crewmate's click on a copy button wrote the clipboard. The window's menu
 * is answered in the main process, which picks Select all, and the copy
 * command copies with nothing selected, so no person's clipboard is read or
 * written. The data is one page this Mac serves on a loopback port; it needs
 * no Mac.
 */

const PAGE = `<!doctype html><html><head><title>Notes</title>
<style>body{margin:0;padding:60px 40px;background:white;font:32px sans-serif}#words{display:inline-block;margin:0;white-space:nowrap}#more{margin-top:80px}</style></head><body>
<p id="words">alpha bravo charlie delta echo</p>
<p id="more">Copy link</p>
<button id="nothing" style="font:inherit">Copy nothing</button>
<p id="answer">no answer</p>
<script>
document.getElementById("nothing").addEventListener("click", () => {
  getSelection().removeAllRanges();
  // A copy with nothing selected runs only when the page cancels this event, and then puts nothing.
  addEventListener("beforecopy", (event) => event.preventDefault(), { once: true });
  document.getElementById("answer").textContent = "copy answered " + document.execCommand("copy");
});
</script>
</body></html>`;

/** Where an element of the task's page sits on the view's picture, at a fraction of its own box across, mid-height. */
async function onPicture(
  app: ElectronApplication,
  page: Page,
  taskId: string,
  url: string,
  id: string,
  across: number,
): Promise<{ x: number; y: number }> {
  const box = (await onPage(
    app,
    url,
    `(() => { const r = document.getElementById(${JSON.stringify(id)}).getBoundingClientRect(); return { x: r.x + r.width * ${across}, y: r.y + r.height / 2 }; })()`,
  )) as { x: number; y: number };
  const canvas = view(page, taskId).locator("[data-browser-canvas]");
  await atRest(canvas);
  const drawn = await canvas.evaluate((node: HTMLCanvasElement) => {
    const r = node.getBoundingClientRect();
    return { left: r.left, top: r.top, scale: r.width / node.width };
  });
  return { x: drawn.left + box.x * drawn.scale, y: drawn.top + box.y * drawn.scale };
}

const selection = (app: ElectronApplication, url: string) =>
  onPage(app, url, "String(getSelection())");

const answer = (app: ElectronApplication, url: string) =>
  onPage(app, url, "document.getElementById('answer')?.textContent ?? null");

/** The site's Copy nothing button pressed by a script with a click behind it, as the crewmate's click is. */
const pressWithoutCaptain = (app: ElectronApplication, url: string) =>
  app.evaluate(async ({ webContents }, siteUrl) => {
    const contents = webContents
      .getAllWebContents()
      .find((candidate) => candidate.getURL().startsWith(siteUrl));
    await contents?.executeJavaScript("document.getElementById('nothing').click()", true);
  }, url);

const writePermission = (app: ElectronApplication, url: string) =>
  onPage(app, url, "navigator.permissions.query({ name: 'clipboard-write' }).then((p) => p.state)");

test("a drag selects the page's words, a right click opens the window's menu, and a site may copy while the captain holds it", async () => {
  test.setTimeout(180_000);
  const launched = await launchApp({ withMockProvider: true, scenarios: [taskBrowserJourneys] });
  const { page, app } = launched;
  const site = createServer((request, response) => {
    // The take journey's crewmate waits for words this page never says.
    if (request.url === "/ready") {
      response.end("no");
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(PAGE);
  });
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", resolve));
  const port = (site.address() as AddressInfo).port;
  const url = `http://127.0.0.1:${port}/`;
  const title = `${TASK_BROWSER_TAKE_MARKER}${url} open`;
  const detail = async (): Promise<TaskDetail> =>
    page.evaluate(async (wanted) => {
      const row = (await window.infinitary.tasks.board()).tasks.find((t) => t.title === wanted);
      return (row ? await window.infinitary.tasks.detail(row.id) : null) as TaskDetail;
    }, title);
  // The window's menu, answered here: what it offered, then the captain's pick of Select all.
  await app.evaluate(({ Menu }) => {
    const offered: string[][] = [];
    (globalThis as Record<string, unknown>).browserMenusOffered = offered;
    Menu.prototype.popup = function popup(this: Electron.Menu, options?: Electron.PopupOptions) {
      offered.push(
        this.items.filter((item) => item.type !== "separator").map((item) => item.label),
      );
      this.getMenuItemById("select-all")?.click();
      options?.callback?.();
    };
  });
  const menusOffered = () =>
    app.evaluate(() => (globalThis as Record<string, unknown>).browserMenusOffered as string[][]);
  try {
    await resizeWindow(app, page, { width: 1280, height: 900 });
    const task = await test.step("the captain takes a task's browser on the page", async () => {
      await promptInput(page).fill(`${SPAWN_PROMPT_MARKER} ${title}`);
      await promptInput(page).press("Enter");
      await expect
        .poll(async () => (await detail().catch(() => null))?.browser, { timeout: 60_000 })
        .toMatchObject({ state: "open" });
      const opened = await detail();
      await expect.poll(() => answer(app, url), { timeout: 30_000 }).toBe("no answer");
      // The crewmate drives: the site's copy command is refused.
      await pressWithoutCaptain(app, url);
      await expect.poll(() => answer(app, url)).toBe("copy answered false");
      await expandDock(page, "now");
      await pressRow(page, opened.key);
      await expectRecordBody(page);
      await taskFact(recordCard(page), "browser").locator("[data-browser-open]").click();
      await view(page, opened.id)
        .locator("[data-browser-chrome]")
        .getByRole("button", { name: TAKE_CONTROL_LABEL })
        .click();
      await expect(view(page, opened.id)).toHaveAttribute("data-browser-state", "captain", {
        timeout: 30_000,
      });
      return opened;
    });

    await test.step("a drag across the words on the picture selects them, and lets the site write the clipboard", async () => {
      // Taking control alone lets no site write: the captain's press does.
      expect(await writePermission(app, url)).not.toBe("granted");
      const from = await onPicture(app, page, task.id, url, "words", 0.004);
      const to = await onPicture(app, page, task.id, url, "words", 1.1);
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 12 });
      await page.mouse.up();
      await expect.poll(() => selection(app, url)).toBe("alpha bravo charlie delta echo");
      expect(await writePermission(app, url)).toBe("granted");
    });

    await test.step("a right click opens the window's Copy, Paste and Select all, and Select all reaches the page", async () => {
      const at = await onPicture(app, page, task.id, url, "words", 0.5);
      await page.mouse.click(at.x, at.y);
      await expect.poll(() => selection(app, url)).toBe("");
      await page.mouse.click(at.x, at.y, { button: "right" });
      await expect.poll(menusOffered).toEqual([["Copy", "Paste", "Select All"]]);
      await expect.poll(() => selection(app, url)).toContain("Copy link");
    });

    await test.step("the captain's press runs a site's copy command, in a page reloaded while the captain holds it", async () => {
      await onPage(app, url, "setTimeout(() => location.reload(), 0)");
      await expect.poll(() => answer(app, url)).toBe("no answer");
      const at = await onPicture(app, page, task.id, url, "nothing", 0.5);
      await page.mouse.click(at.x, at.y);
      await expect.poll(() => answer(app, url)).toBe("copy answered true");
    });

    await test.step("Return control takes the site's clipboard writes and copy command back", async () => {
      await view(page, task.id)
        .locator("[data-browser-chrome]")
        .getByRole("button", { name: RETURN_CONTROL_LABEL })
        .click();
      await expect(view(page, task.id)).not.toHaveAttribute("data-browser-state", "captain");
      await expect.poll(() => writePermission(app, url)).not.toBe("granted");
      await pressWithoutCaptain(app, url);
      await expect.poll(() => answer(app, url)).toBe("copy answered false");
    });
  } finally {
    await stopTaskBrowsers(page);
    await closeSite(site);
    await launched.close();
  }
});
