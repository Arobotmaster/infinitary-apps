import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import * as m from "../../src/shared/i18n/messages.generated";
import { INTEGRATIONS_MCP_WORDS } from "../../src/shared/integrations";
import * as accounts from "../e2e/cloudAccounts";
import { SPAWN_PROMPT_MARKER } from "../e2e/mockProvider";
import { openProject } from "../e2e/projects";
import { promptInput } from "../e2e/prompt";
import { pressRow, recordBar, reportLine, taskKey } from "../e2e/rails";
import { launchSecrets } from "../e2e/secretsHarness";
import { settingsSection } from "../e2e/settings";
import { onPage } from "../e2e/taskBrowser";
import { focusOn, pressKey, runFromSearch } from "../e2e/windowKeys";
import { cleanGitEnv } from "../helpers/gitHttpHost";
import { scratchDir } from "../helpers/scratchDirs";
import { CloudStandIn, KEY } from "../worker-environments/cloudStandIn";
import {
  CLOUD_COMMIT,
  CLOUD_PAGE,
  CLOUD_PORT,
  CLOUD_REPORT,
  CLOUD_TITLE,
  cloudCrew,
  evidenceFolder,
  reading,
} from "./containerCrew";
import { containers, RUNTIME, searchInside } from "./runtime";

/**
 * A crewmate whose commands run at a cloud provider, from the person's yes to
 * the task's close (docs/worker-environments.md, "Cloud sandboxes").
 * INF-18980's goal: "Each provider's key is kept in Secrets and never enters
 * the environment", "no program on a provider's machine can call the app",
 * "The task's browser reaches a page inside over the stream, never through a
 * provider's public address", and "nothing keeps billing after a task
 * closes". The app, Secrets' own code and git are real; E2B is its published
 * requests answered on this computer, each of its machines a container, and
 * the model and the keeping of secrets are stand-ins.
 */

test("a crewmate works at a cloud provider after one yes, and its machine is gone when the task closes", async () => {
  test.setTimeout(8 * 60_000);
  const before = containers();
  const answered: string[] = [];
  const standIn = new CloudStandIn(RUNTIME);
  const address = await standIn.open(scratchDir("infinitary-cloud-ssh-"));
  const launched = await launchSecrets({
    scenarios: [cloudCrew(answered)],
    env: { INFINITARY_CLOUD_SANDBOX_URL: address },
  });
  const { app, page, mockProvider } = launched;
  try {
    const { repo } = await page.evaluate(() =>
      window.infinitary.repos.setup({ kind: "init", name: "website" }),
    );
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", repo.path, ...args], {
        encoding: "utf8",
        env: cleanGitEnv(),
      }).trim();

    await test.step("the person connects the account, then allows this project's code there", async () => {
      await accounts.typeE2bKey(await accounts.openE2bForm(app, page), KEY);
      await expect(accounts.cloudRow(page, "e2b")).toBeVisible();
      await page.getByRole("tab", { name: "Projects", exact: true }).click();
      const settings = await openProject(page, repo.id);
      const runsIn = settings.getByRole("combobox", { name: m.settingsProjectsRunsIn() });
      // The menu offers it only once the home has answered, after the page itself is up.
      await expect(runsIn.locator('option[value="cloud"]')).toHaveCount(1);
      await focusOn(runsIn);
      await runsIn.pressSequentially("Cloud");
      await pressKey(settings.locator("[data-cloud-allow]"), "Enter");
      await expect(settings.locator("[data-runs-in-cloud]")).toContainText("E2B");
      expect(standIn.machines.size).toBe(0);
      await page.locator("[data-project-back]").click();
      await page.keyboard.press("Escape");
    });

    const input = promptInput(page);
    await expect(input).toBeEnabled({ timeout: 30_000 });
    await input.fill(`${SPAWN_PROMPT_MARKER} ${CLOUD_TITLE}`);
    await input.press("Enter");
    const key = await taskKey(page, CLOUD_TITLE);
    const reported = reportLine(page, key).filter({ hasText: CLOUD_REPORT });
    // A start the app refused says why here, where a report that never comes would not.
    const refusal = () =>
      page.evaluate(async (key) => {
        const { tasks } = await window.infinitary.tasks.board();
        return tasks.find((task) => task.key === key)?.startNotice?.reason ?? "no report yet";
      }, key);
    await expect
      .poll(async () => ((await reported.isVisible()) ? CLOUD_REPORT : refusal()), {
        timeout: 4 * 60_000,
      })
      .toBe(CLOUD_REPORT);

    const [machine, ...more] = [...standIn.machines.values()];
    if (!machine) throw new Error("No machine was made.");
    expect(more).toEqual([]);
    const [, shell = ""] = answered;

    await test.step("its machine holds the work, and neither the key nor a way to the app", () => {
      expect(reading(shell, "page")).toBe(CLOUD_PAGE.trim());
      expect(reading(shell, "app")).toBe("none");
      expect(reading(shell, "env")).not.toMatch(/^(?:INFINITARY_|E2B_|GIT_ASKPASS)/m);
      expect(shell).not.toContain(KEY);
      expect(searchInside(machine.name, KEY)).toBe("");
      expect(searchInside(machine.name, CLOUD_PAGE.trim())).toContain("page.html");
    });

    await test.step("the task's browser shows the page served inside", async () => {
      const url = `http://127.0.0.1:${CLOUD_PORT}/page.html`;
      expect(await onPage(app, url, "document.body.innerText.trim()")).toBe(
        CLOUD_PAGE.replace(/<[^>]*>/g, "").trim(),
      );
    });

    await test.step("its commit came home, and what it may cost counts against the limit", async () => {
      expect(git("log", "--branches", "--format=%s")).toContain(CLOUD_COMMIT);
      const cloud = await page.evaluate(
        async () =>
          (await window.infinitary.integrations.list()).integrations.find((row) => row.cloud)
            ?.cloud,
      );
      if (!cloud) throw new Error("No account's row.");
      const { usedUsd, limitUsd, tasks } = cloud;
      expect(tasks).toEqual([{ task: key, title: CLOUD_TITLE, running: true }]);
      expect(usedUsd).toBeGreaterThan(0);
      expect(usedUsd).toBeLessThan(limitUsd);
    });

    // INF-23026's approved design: Remove "names the tasks and asks", and where the work cannot come
    // home "nothing is forgotten and the row says which task's work could not come home".
    await test.step("Remove names the task, and forgets nothing while its work cannot come home", async () => {
      await runFromSearch(app, page, "settings.integrations");
      const asks = page.locator('[data-integration-remove="e2b"]');
      const words = { provider: "E2B", tasks: key };
      const ask = async () => {
        await accounts.fromCloudMenu(page, "E2B", INTEGRATIONS_MCP_WORDS.remove);
        await expect(asks).toContainText(m.integrationsCloudRemoveWords(words));
      };
      await ask();
      const cancel = asks.getByRole("button", { name: m.integrationsSignInCancel() });
      await expect(cancel).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(asks).toHaveCount(0);

      standIn.revoked = true;
      await ask();
      const remove = asks.getByRole("button", { name: INTEGRATIONS_MCP_WORDS.remove });
      await pressKey(remove, "Enter");
      const tab = settingsSection(page, "integrations");
      await expect(tab).toContainText(m.integrationsCloudRemoveStuck(words), { timeout: 30_000 });
      await expect(accounts.cloudRow(page, "e2b")).toBeVisible();
      expect([...standIn.machines.keys()]).toEqual([machine.id]);

      standIn.revoked = false;
      const again = accounts.cloudNewKey(page, "e2b");
      await accounts.typeE2bKey(again, KEY);
      await expect(again).toHaveCount(0);
      await page.keyboard.press("Escape");
    });

    await test.step("closing the task runs its stop there, then deletes the machine", async () => {
      const evidence = evidenceFolder(
        mockProvider?.requestBodies().find((body) => body.includes("/evidence")) ?? "",
      );
      await pressRow(page, key);
      await runFromSearch(app, page, "task.close-done");
      await pressKey(recordBar(page).locator("[data-record-close-done-confirm]"), "Enter");
      await expect.poll(() => standIn.machines.size, { timeout: 90_000 }).toBe(0);
      await expect.poll(containers, { timeout: 30_000 }).toEqual(before);
      expect(readFileSync(join(evidence, "stopped.html"), "utf8")).toBe(CLOUD_PAGE);
    });
  } finally {
    await launched.close();
    await standIn.close();
  }
});
