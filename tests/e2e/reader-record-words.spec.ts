import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { openDatabase } from "../../src/core/storage/db";
import { TaskService } from "../../src/core/tasks/taskService";
import { READER_WORDS, seedReaderRecord } from "../helpers/readerRecord";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { heroShot, regionShot } from "./pictures";
import {
  expandDock,
  expectRecordSized,
  nowFrame,
  openRecord,
  recordCard,
  recordFrame,
  showRecordTab,
} from "./rails";
import { READER_MARKS } from "./readerJourney";
import { pressKey } from "./windowKeys";

async function findRecord(page: Page, task: { key: string; id: string; title: string }) {
  await expandDock(page, "now");
  const query = nowFrame(page).locator("[data-now-query]");
  if (!(await query.isVisible()))
    await page
      .locator('[data-side-panel="now"] header')
      .getByRole("button", { name: "Search tasks" })
      .click();
  await query.fill(task.title);
  await openRecord(page, task.key, task.id);
}

/**
 * INF-6453: the person reads an unsafe data reader's saved words - its
 * report and progress note, and the goal and why of a follow-up it filed -
 * as words alone, while the record keeps them between reader-data marks
 * for the agents that read it. Records written by the helpers the report
 * intake uses; hidden desktop, isolated home and data, no accounts.
 */
// biome-ignore lint/correctness/noEmptyPattern: Playwright needs the fixture slot for testInfo; Electron owns the window.
test("a reader's saved words show on its record without their reader-data marks", async ({}, testInfo) => {
  const userDataDir = scratchDir("infinitary-reader-record-");
  const db = openDatabase(userDataDir);
  const tasks = new TaskService({ db, strict: true });
  const { reader, followup } = seedReaderRecord(tasks);
  // What the agents read stays marked.
  expect(tasks.get(followup.id)?.goal).toMatch(READER_MARKS);
  expect(tasks.get(reader.id)?.outcome).toMatch(READER_MARKS);
  db.close();
  const evidence =
    testInfo.repeatEachIndex === 0 ? process.env.INFINITARY_TASK_EVIDENCE_DIR : undefined;
  const picture = (name: string) => (evidence ? join(evidence, name) : testInfo.outputPath(name));
  const app = await launchApp({ userDataDir, withMockProvider: true });
  try {
    const { page } = app;
    await resizeWindow(app.app, page, { width: 1280, height: 1100 });

    // The follow-up's Info: why it was filed, its goal and its Now line.
    await findRecord(page, followup);
    const pane = recordCard(page);
    await expect(pane.locator("[data-record-why]")).toBeVisible();
    await regionShot(pane, picture("reader-followup-info.png"));
    await expect.soft(pane.locator("[data-record-why]")).toHaveText(READER_WORDS.followup.why);
    await expect.soft(pane.locator("[data-record-goal]")).toHaveText(READER_WORDS.followup.goal);
    await expect
      .soft(pane.locator('[data-task-fact="now"]'))
      .toContainText(`(${reader.key}): ${READER_WORDS.followup.why}`);
    await expect.soft(pane).not.toContainText(READER_MARKS);
    if (evidence)
      await heroShot(app.app, page, { region: pane, name: "reader-words-without-marks" });

    // The reader's Activity: its report and progress note.
    await findRecord(page, reader);
    await showRecordTab(page, "activity");
    const activity = recordFrame(page).locator('[data-record-section="timeline"]');
    const report = activity.locator('[data-record-event="report"]').last();
    if (!(await report.evaluate((node) => (node as HTMLDetailsElement).open)))
      await pressKey(report.locator(":scope > summary"), "Enter");
    await expectRecordSized(page);
    await regionShot(pane, picture("reader-activity.png"));
    await expect
      .soft(report.locator(":scope > [data-record-whole]"))
      .toHaveText(READER_WORDS.report);
    await expect.soft(activity).toContainText(READER_WORDS.progress);
    await expect.soft(activity).not.toContainText(READER_MARKS);

    // The board and both records, as the window and the phones read them, carry no marks.
    const served = await page.evaluate(
      async (ids) => ({
        board: await window.infinitary.tasks.board(),
        details: await Promise.all(ids.map((id) => window.infinitary.tasks.detail(id))),
      }),
      [reader.id, followup.id],
    );
    expect.soft(JSON.stringify(served)).not.toMatch(READER_MARKS);
    expect.soft(served.details[0]?.outcome).toBe(READER_WORDS.report);
    expect.soft(served.details[1]?.goal).toBe(READER_WORDS.followup.goal);
  } finally {
    await app.close();
  }
});
