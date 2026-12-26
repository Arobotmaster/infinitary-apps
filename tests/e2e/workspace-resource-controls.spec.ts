import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, test } from "@playwright/test";
import { repoKey } from "../../src/core/workspace/worktreePool";
import { scratchDir } from "../helpers/scratchDirs";
import { launchApp } from "./launch";
import { resizeWindow } from "./layout";
import { regionShot } from "./pictures";
import { settingRow } from "./settings";
import { focusOn, pressKey, pressWindowKey } from "./windowKeys";

function seedParkedCopies(userDataDir: string) {
  const repo = realpathSync(scratchDir("infinitary-print-shop-"));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "commit.gpgSign=false", "-C", repo, ...args], {
      encoding: "utf8",
    }).trim();
  git("init", "--initial-branch=main");
  writeFileSync(join(repo, "README.md"), "# Print shop\n");
  git("add", "README.md");
  git(
    "-c",
    "user.name=Print Shop",
    "-c",
    "user.email=print@example.test",
    "commit",
    "-m",
    "Open shop",
  );
  const parked = join(userDataDir, "worktree-pool", repoKey(join(repo, ".git")));
  mkdirSync(parked, { recursive: true });
  const now = Date.now();
  const expired = join(parked, `${now - 2 * 24 * 60 * 60_000}-00000001`);
  const fresh = join(parked, `${now}-00000002`);
  for (const slot of [expired, fresh]) git("worktree", "add", "--detach", slot, "main");
  return { expired, fresh };
}

async function choose(select: Locator, key: "ArrowDown" | "ArrowUp", value: string) {
  if (process.platform === "linux") {
    await pressKey(select, key);
  } else {
    await focusOn(select);
    await select.selectOption(value);
  }
  await expect(select).toHaveValue(value);
}

// Upstream #1312: General saves both limits and the new cache age applies without an app restart.
test("sets independent resource limits and expires only the older parked Git copy", async () => {
  const userDataDir = scratchDir("infinitary-resource-controls-");
  const { expired, fresh } = seedParkedCopies(userDataDir);
  const openGeneral = async (running: Awaited<ReturnType<typeof launchApp>>) => {
    const { app, page } = running;
    await resizeWindow(app, page, { width: 1152, height: 800 });
    await pressWindowKey(app, ",", ["meta"]);
    return {
      idle: settingRow(page, "antigravity-idle").getByRole("combobox"),
      cache: settingRow(page, "worktree-cache-age").getByRole("combobox"),
    };
  };

  const first = await launchApp({ userDataDir });
  try {
    const { idle, cache } = await openGeneral(first);
    await expect(idle).toHaveValue("never");
    await expect(cache).toHaveValue("week");
    const before = { olderCopy: existsSync(expired), freshCopy: existsSync(fresh) };
    expect(before).toEqual({ olderCopy: true, freshCopy: true });

    await choose(idle, "ArrowDown", "5-minutes");
    await choose(cache, "ArrowUp", "day");
    await expect.poll(() => existsSync(expired)).toBe(false);
    const after = { olderCopy: existsSync(expired), freshCopy: existsSync(fresh) };
    expect(after.freshCopy).toBe(true);
    await expect(settingRow(first.page, "kept-working-files").getByRole("combobox")).toHaveValue(
      "week",
    );
    await test.info().attach("git-cache-retention", {
      body: JSON.stringify({ before, after }, null, 2),
      contentType: "application/json",
    });
  } finally {
    await first.close();
  }

  const reopened = await launchApp({ userDataDir });
  try {
    const { idle, cache } = await openGeneral(reopened);
    await expect(idle).toHaveValue("5-minutes");
    await expect(cache).toHaveValue("day");
    const group = settingRow(reopened.page, "kept-working-files").locator("..");
    await group.scrollIntoViewIfNeeded();
    await test.info().attach("general-after-restart", {
      body: await regionShot(group),
      contentType: "image/png",
    });
  } finally {
    await reopened.close();
  }
});
