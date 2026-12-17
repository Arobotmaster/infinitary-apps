import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GitHubForge } from "../src/core/forge/providers/github/githubForge";
import { type GitHubStub, hostRepo, seedRepo, startGitHubStub } from "./e2e/githubStub";
import { scratchDir } from "./helpers/scratchDirs";

// Integration cohort (docs/test-cohorts.md): real git for a project's folder and the stand-in's
// own repository of it, and the real GitHubForge against the GitHub stand-in on a local port.

/**
 * INF-14059: a journey whose project folder stands in for GitHub's repository can lose a merge.
 * The app's folder refresh after one merge runs git in the folder as GitHub merges the next, and
 * git refuses a merge there while another process holds the folder's index lock.
 */
const ORIGIN = "https://github.com/octo/meterlab.git";

let github: GitHubStub;
let repoDir: string;
let hosted: (...args: string[]) => string;
let forge: GitHubForge;
const git = (...args: string[]) =>
  execFileSync("git", ["-C", repoDir, ...args], { stdio: "pipe" })
    .toString()
    .trim();

beforeEach(async () => {
  github = await startGitHubStub();
  repoDir = seedRepo(scratchDir("github-stub-repo-")).repoDir;
  hosted = hostRepo(github, repoDir, ORIGIN);
  forge = new GitHubForge(
    { kind: "github", host: "github.com", owner: "octo", name: "meterlab", dir: repoDir },
    { token: async () => "gho_e2e_sign_in", apiBaseUrl: github.url, sleep: async () => {} },
  );
});
afterEach(async () => {
  vi.restoreAllMocks();
  await github.close();
});

/** A crewmate's change on its own branch from main, pushed and opened. */
async function change(part: string) {
  const branch = `fm/task-${part}`;
  git("switch", "--quiet", "-c", branch, "main");
  writeFileSync(join(repoDir, `${part}.txt`), `${part}\n`);
  git("add", ".");
  git("commit", "--quiet", "-m", `feat(${part}): add the ${part} part`);
  git("push", "--quiet", "origin", "HEAD");
  git("switch", "--quiet", "main");
  return forge.openChange({ branch, title: `feat(${part}): add the ${part} part`, body: "" });
}

describe("the GitHub stand-in's own repository of a project", () => {
  it("takes a merge while another git process holds the project folder's index lock", async () => {
    const first = await change("first");
    writeFileSync(join(repoDir, ".git", "index.lock"), "");
    await expect(forge.putIn(first, first.headSha, "squash")).resolves.toEqual({
      sha: first.headSha,
    });
    expect(hosted("rev-parse", "main")).toBe(first.headSha);
    expect(await forge.pull(first.number as number)).toMatchObject({ merged: true });
  });

  it("leaves main and the pull request as they were when main cannot fast-forward to the change", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const first = await change("first");
    const second = await change("second");
    await forge.putIn(first, first.headSha, "squash");
    await expect(forge.putIn(second, second.headSha, "squash")).rejects.toMatchObject({
      failure: "refused",
    });
    expect(hosted("rev-parse", "main")).toBe(first.headSha);
    expect(await forge.pull(second.number as number)).toMatchObject({
      state: "open",
      merged: false,
    });
  });
});
