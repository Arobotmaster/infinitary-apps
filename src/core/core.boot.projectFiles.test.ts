import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Card } from "@shared/cards";
import { englishOf, said } from "@shared/i18n/said";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeHost, waitFor } from "../../tests/helpers/bootedCore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../tests/helpers/taskDelivery";
import { type Core, startCore } from "./index";
import { catalogRefreshesSettled } from "./pi/modelRuntime";
import { seedTask } from "./tasks/seedTask";
import { git } from "./workspace/git";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("./utilityQos", async (importOriginal) =>
  (await import("../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/**
 * Outside reports #1231 and #1776: with a merge card open on a change that
 * adds or edits a file under `.infinitary/`, every start failed with
 * "Cannot access 'scheduler' before initialization", because restoring the
 * card drew its project-files line (docs/project-files.md, "On a merge
 * card") before the core had made the scheduler that names the rules.
 */
describe("a merge card on a change to the project's own files, open at a restart", () => {
  let core: Core | undefined;
  let userDataDir: string;

  afterEach(async () => {
    await core?.dispose();
    core = undefined;
    await catalogRefreshesSettled();
    rmSync(userDataDir, { recursive: true, force: true });
  });

  it("starts, and the restored card says what merging does to each rule by its name (#1231, #1776)", async () => {
    userDataDir = scratchDir("infinitary-core-project-files-card-");
    process.env.PI_OFFLINE = "1";
    const earlier = await startCore(fakeHost(userDataDir).host);
    core = earlier;
    const { repo } = await earlier.services.repos.setup({ kind: "init", name: "harbour" });
    const commit = async (files: Record<string, string>, message: string) => {
      for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(join(repo.path, path)), { recursive: true });
        writeFileSync(join(repo.path, path), text);
      }
      await git(repo.path, ["add", "-A"]);
      await git(repo.path, [
        "-c",
        "user.name=Harbour",
        "-c",
        "user.email=harbour@localhost",
        "commit",
        "--quiet",
        "-m",
        message,
      ]);
    };
    // The default branch declares the nightly rule, which the app reads in turned off.
    await commit(
      {
        ".infinitary/rules/nightly.json": JSON.stringify({
          name: "Nightly sweep",
          when: { kind: "every", minutes: 1440 },
        }),
        ".infinitary/rules/nightly.md": "Sweep the docs for broken links.",
      },
      "Add the nightly rule",
    );
    await earlier.services.projectFiles.read(repo.id, { fetch: false });
    expect(earlier.services.scheduler.fileRules(repo.id).map((rule) => rule.name)).toEqual([
      "Nightly sweep",
    ]);
    // The task's change adds the triage rule and rewrites the nightly rule's prompt.
    const defaultBranch = await git(repo.path, ["branch", "--show-current"]);
    await git(repo.path, ["switch", "--quiet", "-c", "inf/triage-rule"]);
    await commit(
      {
        ".infinitary/rules/triage.json": JSON.stringify({
          name: "Triage",
          when: { kind: "every", minutes: 60 },
        }),
        ".infinitary/rules/triage.md": "Label each new issue.",
        ".infinitary/rules/nightly.md": "Sweep the docs and the site for broken links.",
      },
      "Add the triage rule",
    );
    const head = await git(repo.path, ["rev-parse", "HEAD"]);
    await git(repo.path, ["switch", "--quiet", defaultBranch]);
    seedTask(earlier.services.tasks, {
      id: "t-triage",
      title: "Add the triage rule",
      status: "idle",
      repoId: repo.id,
      repoDir: repo.path,
      branch: "inf/triage-rule",
    });
    seedDelivery(earlier.services.tasks, "t-triage", { mode: "queue-pr", headSha: head });
    earlier.services.supervisor.cards.hostCards.raiseHostCard({
      id: "card-merge-triage",
      taskId: "t-triage",
      title: "Add the triage rule",
      meta: "the app",
      body: '<p>The triage rule is ready to merge.</p><div class="inf-facts" data-facts></div>',
      actions: [
        {
          id: "merge",
          label: "Merge",
          variant: "primary",
          effect: { kind: "merge", after: "close" },
        },
      ],
    });
    const filesLine = (cards: readonly Card[]) => {
      const body = cards.find((card) => card.id === "card-merge-triage")?.body ?? "";
      const line = body.match(/<div class="inf-foot-files" data-project-files>(.*?)<\/div>/)?.[1];
      return [...(line ?? "").matchAll(/<p [^>]*>([^<]*)<\/p>/g)].map((each) => each[1]);
    };
    const shown = () => earlier.services.supervisor.cards.snapshot();
    // The app reads what the change does under .infinitary/ from git and draws it on the card.
    await waitFor(() => filesLine(shown()).length === 2, 30_000);
    await earlier.dispose();
    core = undefined;
    await catalogRefreshesSettled();

    const next = await startCore(fakeHost(userDataDir).host);
    core = next;
    expect(filesLine(await next.dispatch("inf:cards:list", []))).toEqual([
      englishOf(said("projectFilesMergePrompt", { rule: "Nightly sweep" })),
      englishOf(said("projectFilesMergeAdd", { rule: "triage" })),
    ]);
  }, 60_000);
});
