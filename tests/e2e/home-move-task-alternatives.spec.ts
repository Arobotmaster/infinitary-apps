import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { joinHome } from "../../src/core/helper/join";
import { HOME_MOVE_WORDS } from "../../src/core/homeMove/words";
import { captainTurn, renderWake } from "../../src/core/orchestrator/wakes";
import { catalogRefreshesSettled } from "../../src/core/pi/modelRuntime";
import * as m from "../../src/shared/i18n/messages.generated";
import { claimedPort } from "../helpers/claimedPort";
import { scratchDir } from "../helpers/scratchDirs";
import {
  seedAccountAuth,
  seedAccountRegistry,
  seedAccountStore,
  seedMockModelCatalog,
} from "./accountFixtures";
import { waitForFirstmateIdle } from "./crew";
import { abilitySwitch, BUILDER, openDevices, selectDevice } from "./deviceFixtures";
import { FIRST_CONTACT_TIMEOUT_MS } from "./helperContact";
import { type HelperRun, startHelper } from "./helperRun";
import { appVersion, MACBOOK, projectRepository } from "./homeMoveFixtures";
import { type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { MOCK_PROVIDER_ID, mockModelsJson } from "./mockModels";
import { heroShot, regionShot } from "./pictures";
import { served } from "./providerRequest";
import { seedQuotaFixture } from "./quotaFixtures";
import { HELD_MOVE_TURN_MARKER, heldMoveTurn } from "./scenarios/heldMoveTurn";
import { starterFor } from "./starters";
import { pressKey } from "./windowKeys";

const MODEL = starterFor("xai", "medium");
const MODEL_NAME = "Grok crew model";
const HOME = "Mac mini";
const WORKER = "Linux workstation";
const ACCOUNT = "acct-crew";
const SIZE = { width: 1280, height: 800 };

function models(port: number): string {
  const config = JSON.parse(mockModelsJson(port));
  config.providers.xai = {
    ...config.providers[MOCK_PROVIDER_ID],
    models: [{ id: MODEL, name: MODEL_NAME, input: ["text", "image"] }],
  };
  return JSON.stringify(config);
}

function seedCrew(dir: string): void {
  seedAccountStore(dir, "xai", ACCOUNT);
  seedAccountAuth(dir, "xai", ACCOUNT, { xai: { type: "api_key", key: "disposable-key" } });
  seedAccountRegistry(dir, [
    { id: ACCOUNT, providerId: "xai", kind: "api_key", label: "Crew", enabled: true, createdAt: 1 },
  ]);
}

async function joinWorker(app: LaunchedApp, name: string, runs: HelperRun[], modelPort?: number) {
  const root = scratchDir("infinitary-home-alternative-computer-");
  const dataDir = join(root, "work");
  const port = await claimedPort();
  if (modelPort !== undefined) {
    seedCrew(dataDir);
    seedMockModelCatalog(dataDir, models(modelPort));
  }
  const invite = await app.page.evaluate(() => window.infinitary.devices.invite({ kind: "work" }));
  const joined = await joinHome({
    text: invite.link,
    dataDir,
    io: { say: () => {}, ask: async () => "yes" },
    device: { name, user: BUILDER },
    timeoutMs: 5_000,
  });
  if (!joined.ok) throw new Error(joined.reason);
  const started = startHelper({
    dataDir,
    say: () => {},
    log: () => {},
    retryMs: [50],
    appVersion: appVersion(),
    homeFolder: join(root, "home"),
    homeMoveFree: () => 1024 ** 4,
    homeFirewall: async () => null,
    startHome: async () => false,
    homeAddresses: () => [`127.0.0.1:${port}`],
  });
  if (!started.ok) throw new Error(started.reason);
  runs.push(started.run);
  await expect
    .poll(() => started.run.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
    .toBe("in-reach");
  return { id: joined.grant.deviceId, dataDir };
}

// Issue #1586: a task your destination cannot run should have a way to move without closing Ready.
for (const compatible of [true, false]) {
  test(
    compatible
      ? "Ready can move the same task and its work to an eligible computer"
      : "Ready offers no move when another online computer cannot run the task",
    async () => {
      test.setTimeout(240_000);
      const userDataDir = scratchDir("infinitary-home-alternatives-");
      const quota = join(userDataDir, "quota");
      const generatedAt = new Date().toISOString();
      seedCrew(userDataDir);
      seedQuotaFixture(
        quota,
        { generatedAt, providers: [] },
        {
          generatedAt,
          models: [
            {
              provider: "grok",
              id: MODEL,
              label: MODEL_NAME,
              effectivePercentRemaining: 80,
            },
          ],
        },
      );
      const app = await launchApp({
        userDataDir,
        withMockProvider: true,
        modelsJson: models,
        scenarios: compatible ? [heldMoveTurn] : [],
        env: { ...MACBOOK, PI_OFFLINE: "1", INFINITARY_QUOTA_FIXTURE_DIR: quota },
      });
      const { page, mockProvider } = app;
      const runs: HelperRun[] = [];
      try {
        if (!mockProvider) throw new Error("The stand-in provider did not start.");
        await resizeWindow(app.app, page, SIZE);
        const { repo } = await page.evaluate(async (path) => {
          const result = await window.infinitary.repos.setup({
            kind: "adopt",
            path,
            name: "website",
          });
          await window.infinitary.devices.runsOn(result.repo.id, null);
          return result;
        }, projectRepository());
        await waitForFirstmateIdle(page);
        const title = "Fix the footer";
        const words = `Fix the footer in website${compatible ? ` ${HELD_MOVE_TURN_MARKER}` : ""}.`;
        const response = mockProvider.scriptFirstmateTurn(
          served({ kind: "user", origin: "captain", body: renderWake(captainTurn(words, false)) }),
          [
            {
              name: "spawn_crewmate",
              args: {
                title,
                goal: "The footer is fixed.",
                user_words: words,
                repo_id: repo.id,
                shape: { skipped_plan_because: "A one-line fix" },
              },
            },
          ],
        );
        // e2e-typed-words: the captain commissions a task using the source's only account
        await page.evaluate((text) => window.infinitary.conversation.send(text), words);
        await expect.poll(response.outcome, { timeout: 30_000 }).toMatchObject({ state: "closed" });
        const findTask = async () =>
          (await page.evaluate(() => window.infinitary.tasks.board())).tasks.find(
            (task) => task.title === title,
          );
        await expect.poll(findTask, { timeout: 60_000 }).toMatchObject({ status: "active" });
        const task = await findTask();
        if (!task) throw new Error("The started task was not on the board.");
        if (compatible) await expect.poll(mockProvider.heldRequests, { timeout: 60_000 }).toBe(1);
        else await expect.poll(findTask, { timeout: 60_000 }).toMatchObject({ activity: "idle" });
        const here = join(userDataDir, "worktrees", task.id);
        const gitBranch = (cwd: string) =>
          execFileSync("git", ["branch", "--show-current"], { cwd, encoding: "utf8" }).trim();
        const branch = gitBranch(here);
        const notes = "Keep the footer links in keyboard order.\n";
        writeFileSync(join(here, "footer-notes.md"), notes);
        const target = await joinWorker(app, HOME, runs);
        const other = await joinWorker(
          app,
          WORKER,
          runs,
          compatible ? mockProvider.port : undefined,
        );
        await openDevices(page);
        await selectDevice(page, target.id);
        const ready = page.locator(`[data-home-move="${target.id}"]`);
        const now = ready.getByRole("button", { name: m.settingsDevicesMoveNow() });
        const line = ready.locator('[data-level="blocks"]').filter({ hasText: task.key });
        const moveTo = line.getByRole("button", {
          name: m.settingsDevicesMoveTo({ device: WORKER }),
        });
        await pressKey(abilitySwitch(page, target.id, "runs"), "Space");
        await expect(line).toContainText(MODEL_NAME, { timeout: 30_000 });
        await expect(ready).toContainText(
          m.devicesMoveReachDevices({ devices: WORKER, computer: HOME }),
        );
        await expect(now).toBeDisabled();
        expect(await findTask()).toMatchObject({ id: task.id, executionDeviceId: null });
        if (!compatible) {
          await expect(line).toContainText(HOME_MOVE_WORDS.taskStays("").trim());
          await expect(line.getByRole("button")).toHaveCount(0);
          await regionShot(ready, test.info().outputPath("ready-no-eligible-worker.png"));
          return;
        }
        await expect(moveTo).toBeEnabled();
        await expect(line.getByRole("button")).toHaveCount(1);
        await regionShot(ready, test.info().outputPath("ready-after.png"));
        await heroShot(app.app, page, {
          region: ready,
          name: "home-move-task-alternatives",
          dir: test.info().outputPath("hero"),
        });
        await pressKey(moveTo, "Enter");
        await expect(line.getByRole("status")).toContainText(m.crewmateMoveTurnEnds());
        await expect(now).toBeDisabled();
        expect(await findTask()).toMatchObject({ id: task.id, executionDeviceId: null });
        await regionShot(ready, test.info().outputPath("ready-task-waiting.png"));
        mockProvider.releaseHeldCrew();
        await expect(now).toBeEnabled({ timeout: 60_000 });
        await expect(line).toHaveCount(0);
        await expect
          .poll(findTask)
          .toMatchObject({ id: task.id, key: task.key, executionDeviceId: other.id });
        const there = join(other.dataDir, "worktrees", task.id);
        const arrived = {
          branch: gitBranch(there),
          notes: readFileSync(join(there, "footer-notes.md"), "utf8"),
        };
        expect(arrived).toEqual({ branch, notes });
        await expect(
          ready.getByRole("button", { name: m.settingsDevicesMoveNotNow() }),
        ).toBeFocused();
        await regionShot(ready, test.info().outputPath("ready-task-moved.png"));
        const moved = await findTask();
        writeFileSync(
          test.info().outputPath("transferred-work.json"),
          JSON.stringify({
            before: { id: task.id, key: task.key, branch, notes },
            after: {
              id: moved?.id,
              key: moved?.key,
              deviceId: moved?.executionDeviceId,
              ...arrived,
            },
            worker: { name: WORKER, deviceId: other.id },
          }),
        );
      } finally {
        mockProvider?.releaseHeldCrew();
        await Promise.all(runs.map((run) => run.stop()));
        await catalogRefreshesSettled();
        await app.close();
      }
    },
  );
}
