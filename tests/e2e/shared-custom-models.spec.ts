import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { startComputerAccounts } from "../../src/core/helper/accounts";
import { joinHome } from "../../src/core/helper/join";
import { startSignIns } from "../../src/core/helper/signIns";
import { deviceSetupTitle } from "../../src/shared/deviceSetup";
import * as m from "../../src/shared/i18n/messages.generated";
import { signInPlace } from "../../src/shared/signIns";
import { scratchDir } from "../helpers/scratchDirs";
import { customApiBlock, fillCustomApi, saveCustomApi } from "./customApi";
import { startCustomApiFixture } from "./customApiFixture";
import { BUILDER, showComputerAccounts, showHomeAccounts } from "./deviceFixtures";
import { leaveSettings } from "./handoverCards";
import { FIRST_CONTACT_TIMEOUT_MS } from "./helperContact";
import { startHelper } from "./helperRun";
import { builtAppDir, type LaunchedApp, launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { startMockProvider } from "./mockProvider";
import {
  closeModelPanel,
  levelLane,
  modelName,
  openModelPanel,
  openModelsBoard,
  setLevelInPanel,
} from "./modelsBoard";
import { promptInput } from "./prompt";
import { expectNoCard, shownCard } from "./stack";
import { ask, projectWithOrigin } from "./workComputerSecrets";

const MODELS = [
  "atlas/text-standard",
  "atlas/text-fast",
  "atlas/text-long",
  "atlas/coder",
  "atlas/vision",
];
const MODEL = "atlas/text-standard";
const FALLBACK = "atlas/text-fast";
const GROUP = "Atlas gateway";

async function intelligence(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Intelligence", exact: true }).click();
}

async function workComputer(page: Page, name: string, index: number) {
  const dataDir = scratchDir("infinitary-e2e-shared-model-computer-");
  const invite = await page.evaluate(() => window.infinitary.devices.invite({ kind: "work" }));
  const user = { name: name.toLowerCase(), uid: BUILDER.uid + index };
  const device = { name, user };
  const joined = await joinHome({
    text: invite.link,
    dataDir,
    io: { say: () => {}, ask: async () => "yes" },
    device,
    timeoutMs: 5_000,
  });
  if (!joined.ok) throw new Error(joined.reason);
  const started = startHelper({
    dataDir,
    say: () => {},
    retryMs: [50],
    log: () => {},
    appVersion: JSON.parse(readFileSync(join(builtAppDir(), "package.json"), "utf8")).version,
    signIns: (options) =>
      startSignIns({
        ...options,
        accounts: (config) =>
          startComputerAccounts({ ...config, claude: { available: () => false }, clock: false }),
      }),
  });
  if (!started.ok) throw new Error(started.reason);
  try {
    await expect
      .poll(() => started.run.state().contact, { timeout: FIRST_CONTACT_TIMEOUT_MS })
      .toBe("in-reach");
    const setup = deviceSetupTitle(signInPlace({ name, user: user.name, onThisMac: true }));
    await expect(shownCard(page, setup)).toBeVisible();
    await page.getByRole("button", { name: "Not now", exact: true }).click();
    await expectNoCard(page, setup);
    return { id: joined.grant.deviceId, stop: () => started.run.stop() };
  } catch (error) {
    await started.run.stop();
    throw error;
  }
}

async function connect(
  page: Page,
  gateway: { url: string; key: string },
  name: string,
  pick: string[],
  device?: { id: string; name: string },
) {
  const add = device
    ? (await showComputerAccounts(page, device.id)).locator("[data-connect-custom-api]")
    : page.locator('[data-connect-chips="foot"] [data-connect-custom-api]').first();
  if (!device) await showHomeAccounts(page);
  await add.click();
  await fillCustomApi(page, {
    name,
    address: gateway.url,
    key: gateway.key,
    pick,
    network: "local",
    who: device?.name,
    protocol: "openai-completions",
  });
  expect(await saveCustomApi(page)).toBe("saved");
}

async function sendWork(
  app: LaunchedApp,
  title: string,
  intelligence: "high" | "medium",
  deviceId?: string,
) {
  const repoId = await app.page.evaluate(
    async ({ path, device, name }) => {
      const { repo } = await window.infinitary.repos.setup({ kind: "adopt", path, name });
      await window.infinitary.devices.runsOn(repo.id, device ?? null);
      return repo.id;
    },
    { path: projectWithOrigin(), device: deviceId, name: title },
  );
  await ask(app, title, [
    {
      name: "spawn_crewmate",
      args: {
        title,
        goal: title,
        user_words: title,
        repo_id: repoId,
        shape: { skipped_plan_because: "Inspect one README", intelligence },
      },
    },
  ]);
}

function crewRequest(fixture: Awaited<ReturnType<typeof startCustomApiFixture>>, title: string) {
  // The host's classification and other preflight requests also carry the task title.
  return fixture.requests.find(({ body }) => {
    const messages = JSON.stringify(body.messages) ?? "";
    return messages.includes("You are a crewmate") && messages.includes(title);
  });
}

async function taskRoute(page: Page, title: string) {
  return page.evaluate(async (name) => {
    const { tasks } = await window.infinitary.tasks.board();
    const task = tasks.find((row) => row.title === name);
    if (!task) return null;
    const { modelLabel } = await window.infinitary.tasks.detail(task.id);
    return { model: modelLabel, level: task.tier };
  }, title);
}

// Upstream #2305: the board shares placement, but requests and usage stay with the computer that serves it.
test("shares custom model defaults without sharing endpoints, keys or usage", async () => {
  test.setTimeout(240_000);
  const mock = await startMockProvider();
  let app: LaunchedApp | undefined;
  const port = mock.port;
  const fixtureList = {
    object: "list",
    data: MODELS.map((id) => ({
      id,
      context_length: 200_000,
      max_completion_tokens: 4096,
      reasoning: true,
      reasoning_levels: ["low", "medium", "high"],
    })),
  };
  const cleanups: Array<() => Promise<void>> = [];
  const gateway = async () => {
    const fixture = await startCustomApiFixture(port, undefined, fixtureList, "requested");
    cleanups.push(fixture.close);
    return { fixture, url: fixture.baseUrl, key: randomUUID() };
  };
  try {
    app = await launchApp({ reuseMockProvider: mock, env: { PI_OFFLINE: "1" } });
    const { page } = app;
    const home = await gateway();
    const builder = await gateway();
    const reviewer = await gateway();
    const workshop = await gateway();
    const personal = await gateway();
    const workers = [];
    for (const [index, name] of ["Builder", "Reviewer", "Workshop"].entries()) {
      const device = await workComputer(page, name, index);
      cleanups.push(device.stop);
      workers.push({ ...device, name });
    }
    const [build, review, shop] = workers;
    if (!build || !review || !shop) throw new Error("The three work computers did not join.");
    await resizeWindow(app.app, page, { width: 1440, height: 900 });
    await intelligence(page);
    await connect(page, home, "Atlas home", MODELS);
    await connect(page, builder, "Atlas worker", MODELS, build);
    await connect(page, reviewer, "Atlas review", MODELS, review);
    await connect(page, workshop, "Atlas workshop", MODELS.slice(0, -1), shop);
    await connect(page, personal, "Personal models", [MODEL]);
    await showHomeAccounts(page);

    const board = await openModelsBoard(page);
    const off = levelLane(board, "off");
    await expect(modelName(off, MODEL)).toHaveCount(5);
    await board.getByText(m.settingsCustomGroups(), { exact: true }).click();
    await board.getByRole("button", { name: m.settingsCustomGroupAdd(), exact: true }).click();
    await board.getByRole("textbox", { name: m.settingsCustomGroupName() }).fill(GROUP);
    for (const label of ["Atlas home", "Atlas worker", "Atlas review", "Atlas workshop"])
      await board.getByRole("checkbox", { name: new RegExp(`^${label}`) }).check();
    await board.getByRole("button", { name: "Save", exact: true }).click();
    await expect(modelName(off, MODEL)).toHaveCount(2);
    const sharedRows = off.locator("[data-model-row]").filter({ hasText: GROUP });
    await expect(sharedRows).toHaveCount(5);
    await expect(sharedRows.filter({ hasText: MODEL })).toContainText(
      "Builder, Reviewer, Workshop",
    );
    await expect(sharedRows.filter({ hasText: "atlas/vision" })).not.toContainText("Workshop");
    const groupedRows = await sharedRows.allTextContents();

    const panel = await openModelPanel(page, sharedRows, MODEL);
    await setLevelInPanel(panel, MODEL, "high", true);
    const high = levelLane(board, "high");
    await expect(modelName(high, MODEL)).toHaveCount(1);
    await high.getByRole("combobox", { name: new RegExp(MODEL) }).selectOption("medium");
    await panel
      .getByRole("combobox", { name: "Computer", exact: true })
      .selectOption({ label: "Builder" });
    const pin = panel.getByRole("switch", {
      name: m.settingsLevelsAlwaysUseLabel({ model: MODEL }),
    });
    await pin.click();
    await expect(pin).toHaveAttribute("aria-checked", "true");
    const allow = panel.getByRole("switch", { name: m.settingsCustomGroupEnabled(), exact: true });
    await allow.click();
    await expect(allow).toHaveAttribute("aria-checked", "false");
    await panel
      .getByRole("combobox", { name: "Computer", exact: true })
      .selectOption({ label: "Reviewer" });
    await expect(pin).toHaveAttribute("aria-checked", "false");
    const level = panel.getByRole("combobox", { name: m.settingsCustomGroupLevel(), exact: true });
    const reasoning = panel.getByRole("combobox", { name: m.uiTaskFactsReasoning(), exact: true });
    await level.selectOption("medium");
    await expect(level).toHaveValue("medium");
    await reasoning.selectOption("low");
    await expect(reasoning).toHaveValue("low");
    await closeModelPanel(board);
    const alternate = await openModelPanel(page, off, FALLBACK);
    await setLevelInPanel(alternate, FALLBACK, "low", true);
    await expect(modelName(levelLane(board, "low"), FALLBACK)).toBeVisible();
    // A disconnected work computer's connection remains editable even when its account no longer appears.
    const workshopAccount = await page.evaluate(async (deviceId) => {
      const devices = await window.infinitary.devices.signIns();
      return devices
        .find((row) => row.deviceId === deviceId)
        ?.signIns?.custom?.find((row) => row.label === "Atlas workshop")?.accountId;
    }, shop.id);
    if (!workshopAccount)
      throw new Error("Workshop's connection is missing from its account list.");
    await showComputerAccounts(page, shop.id);
    const workshopBlock = customApiBlock(page, workshopAccount).block;
    const disconnect = m.accountsCustomApiDisconnect();
    await workshopBlock.getByRole("button", { name: disconnect, exact: true }).click();
    await workshopBlock
      .getByRole("button", { name: m.accountsCustomApiKeepConnection(), exact: true })
      .locator("..")
      .getByRole("button", { name: disconnect, exact: true })
      .click();
    await expect(workshopBlock).toHaveCount(0);
    await showHomeAccounts(page);
    const editBoard = await openModelsBoard(page);
    const editGroup = editBoard.getByRole("button", {
      name: m.settingsCustomGroupEdit({ name: GROUP }),
    });
    if (!(await editGroup.isVisible()))
      await editBoard.getByText(m.settingsCustomGroups(), { exact: true }).click();
    await editGroup.click();
    const unavailable = editBoard.getByRole("checkbox", {
      name: `Workshop ${m.settingsCustomGroupOffline()}`,
      exact: true,
    });
    await expect(unavailable).toBeChecked();
    await unavailable.uncheck();
    await expect(unavailable).not.toBeChecked();
    await editBoard.getByRole("button", { name: m.accountsCustomApiSave(), exact: true }).click();
    await editGroup.click();
    await expect(unavailable).toHaveCount(0);
    await editBoard.getByRole("button", { name: m.accountsCustomApiCancel(), exact: true }).click();
    // Keep the first mate on the separate connection so its requests do not count as Atlas work.
    const personalAccount = await page.evaluate(
      async () =>
        (await window.infinitary.accounts.custom.list()).find(
          (row) => row.label === "Personal models",
        )?.accountId,
    );
    if (!personalAccount) throw new Error("Personal models is missing from the home account list.");
    await customApiBlock(page, personalAccount).firstmate(MODEL).check();
    await leaveSettings(page);

    await expect(promptInput(page)).toBeEnabled();

    const runs: Array<{
      work: string;
      requestedLevel: string;
      task: Awaited<ReturnType<typeof taskRoute>>;
      model: unknown;
      accountKeyMatched: boolean;
      effort: unknown;
    }> = [];
    for (const { title, target, serve, model, reasoning, level, servedLevel } of [
      {
        title: "Inspect the home README",
        target: undefined,
        serve: home,
        model: MODEL,
        reasoning: "medium",
        level: "high",
        servedLevel: "high",
      },
      {
        title: "Inspect the builder README",
        target: build.id,
        serve: builder,
        model: FALLBACK,
        reasoning: undefined,
        level: "medium",
        servedLevel: "low",
      },
      {
        title: "Inspect the reviewer README",
        target: review.id,
        serve: reviewer,
        model: MODEL,
        reasoning: "low",
        level: "medium",
        servedLevel: "medium",
      },
    ] as const) {
      await sendWork(app, title, level, target);
      await expect
        .poll(
          () => {
            const request = crewRequest(serve.fixture, title);
            const effort = request?.body.reasoning_effort;
            return {
              model: request?.body.model,
              keyMatches: request?.key === serve.key,
              ...(reasoning ? { effort } : {}),
            };
          },
          { timeout: 60_000 },
        )
        .toEqual({
          model,
          keyMatches: true,
          ...(reasoning ? { effort: reasoning } : {}),
        });
      await expect.poll(() => taskRoute(page, title)).toEqual({ model, level: servedLevel });
      const request = crewRequest(serve.fixture, title);
      runs.push({
        work: title,
        requestedLevel: level,
        task: await taskRoute(page, title),
        model: request?.body.model,
        accountKeyMatched: request?.key === serve.key,
        effort: request?.body.reasoning_effort,
      });
    }
    const local = await page.evaluate(() => window.infinitary.accounts.custom.list());
    const remote = await page.evaluate(() => window.infinitary.devices.signIns());
    const accountIds = [
      local.find((row) => row.label === "Atlas home")?.accountId,
      remote
        .find((row) => row.deviceId === build.id)
        ?.signIns?.custom?.find((row) => row.label === "Atlas worker")?.accountId,
      remote
        .find((row) => row.deviceId === review.id)
        ?.signIns?.custom?.find((row) => row.label === "Atlas review")?.accountId,
    ];
    expect(accountIds.every(Boolean) && new Set(accountIds).size === 3).toBe(true);
    const readUsage = async () => {
      const reading = await page.evaluate(() => window.infinitary.quota.refresh());
      return accountIds.map(
        (id) => reading?.spend?.find((row) => row.accountId === id)?.records ?? 0,
      );
    };
    await expect
      .poll(async () => (await readUsage()).map((records) => records > 0), { timeout: 60_000 })
      .toEqual([true, true, true]);
    const usageRecords = await readUsage();

    await intelligence(page);
    const reopened = await openModelsBoard(page);
    const selected = await openModelPanel(page, levelLane(reopened, "high"), MODEL);
    await selected
      .getByRole("combobox", { name: "Computer", exact: true })
      .selectOption({ label: "Reviewer" });
    await expect(
      selected.getByRole("combobox", { name: m.settingsCustomGroupLevel(), exact: true }),
    ).toHaveValue("medium");
    await selected
      .getByRole("combobox", { name: m.settingsCustomGroupLevel(), exact: true })
      .selectOption("");
    await expect(
      selected.getByRole("combobox", { name: m.settingsCustomGroupLevel(), exact: true }),
    ).toHaveValue("");
    await leaveSettings(page);
    const title = "Inspect the README with inherited settings";
    await sendWork(app, title, "high", review.id);
    await expect
      .poll(() => crewRequest(reviewer.fixture, title)?.body.reasoning_effort, { timeout: 60_000 })
      .toBe("medium");
    const { userDataDir, homeDir } = app;
    await app.close();
    app = undefined;
    app = await launchApp({
      reuseMockProvider: mock,
      userDataDir,
      homeDir,
      env: { PI_OFFLINE: "1" },
    });
    await intelligence(app.page);
    const restored = await openModelsBoard(app.page);
    await expect(modelName(levelLane(restored, "high"), MODEL)).toHaveCount(1);
    const restoredPanel = await openModelPanel(app.page, levelLane(restored, "high"), MODEL);
    await restoredPanel
      .getByRole("combobox", { name: "Computer", exact: true })
      .selectOption({ label: "Builder" });
    const restoredSwitch = restoredPanel.getByRole("switch", {
      name: m.settingsCustomGroupEnabled(),
      exact: true,
    });
    await expect(restoredSwitch).toHaveAttribute("aria-checked", "false");
    await test.info().attach("shared-model-readings.json", {
      contentType: "application/json",
      body: JSON.stringify(
        {
          groupedRows,
          unavailableConnectionRemoved: true,
          runs,
          usageRecords,
          inheritedEffort: crewRequest(reviewer.fixture, title)?.body.reasoning_effort,
          builderAllowedAfterRestart:
            (await restoredSwitch.getAttribute("aria-checked")) === "true",
        },
        null,
        2,
      ),
    });
  } finally {
    for (const stop of cleanups.reverse()) await stop();
    await app?.close();
    await mock.close();
  }
});
