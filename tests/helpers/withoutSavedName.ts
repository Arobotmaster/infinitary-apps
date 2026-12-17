import { vi } from "vitest";
import { git } from "../../src/core/workspace/git";
import { scratchDir } from "./scratchDirs";

/**
 * Runs `land` as on a computer with no git name saved anywhere: none in the
 * project, an empty home folder, no system settings and none in the app's
 * environment. The fixture's project saves the app's name, which a person's
 * own project does not. `user.useConfigOnly` stops git guessing one from the
 * account and computer names, so git refuses a commit here the way it does
 * where that guess fails.
 */
export async function withoutSavedName(repoDir: string, land: () => Promise<void>): Promise<void> {
  await git(repoDir, ["config", "--unset", "user.name"]);
  await git(repoDir, ["config", "--unset", "user.email"]);
  await git(repoDir, ["config", "user.useConfigOnly", "true"]);
  for (const name of [
    "GIT_AUTHOR_NAME",
    "GIT_AUTHOR_EMAIL",
    "GIT_COMMITTER_NAME",
    "GIT_COMMITTER_EMAIL",
    "GIT_CONFIG_GLOBAL",
    "XDG_CONFIG_HOME",
  ])
    vi.stubEnv(name, undefined);
  vi.stubEnv("HOME", scratchDir("infinitary-no-git-name-"));
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  try {
    await land();
  } finally {
    vi.unstubAllEnvs();
  }
}
