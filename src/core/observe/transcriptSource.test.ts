import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { encodeClaudeProjectDir, locateClaudeTranscriptAsync } from "../claude/claudeTranscript";
import type { TaskRecord } from "../storage/taskRecords";
import { createCrewmateTranscriptResolver } from "./transcriptSource";

// The walk runs as shipped; the spy only counts its starts and hands the test
// each one to await.
vi.mock("../claude/claudeTranscript", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../claude/claudeTranscript")>();
  return { ...actual, locateClaudeTranscriptAsync: vi.fn(actual.locateClaudeTranscriptAsync) };
});

const walks = vi.mocked(locateClaudeTranscriptAsync);
afterEach(() => walks.mockClear());

/** A Claude account's store beside other crewmates' sessions, and a worktree reached through a link. */
function claudeStore() {
  const root = scratchDir("infinitary-transcript-source-");
  const worktree = join(root, "worktrees", "e4f169f6");
  mkdirSync(worktree, { recursive: true });
  const linked = join(root, "linked-worktree");
  symlinkSync(worktree, linked);
  const configDir = join(root, "claude-store");
  const projects = join(configDir, "projects");
  for (const [other, session] of [
    ["08696ecf", "6b1d2f0e-1c4a-4d6e-9f3b-2a7c5e8d9b01"],
    ["11d0c3aa", "c02f9e71-5b8d-4a3c-8e6f-1d4b7a9c2e55"],
  ] as const) {
    const dir = join(projects, encodeClaudeProjectDir(join(root, "worktrees", other)));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${session}.jsonl`), "");
  }
  const resolve = createCrewmateTranscriptResolver({
    backendOf: () => "claude",
    configDirOf: () => configDir,
    recordDirOf: (taskId) => join(root, "crewmates", taskId, "sessions"),
  });
  const task = (id: string, sessionFile: string) =>
    ({
      id,
      accountId: "claude-account",
      deviceId: null,
      sessionFile,
      worktreeDir: linked,
    }) as TaskRecord;
  // The client names the session's folder after the worktree as the system resolves it.
  const clientFolder = join(projects, encodeClaudeProjectDir(realpathSync(linked)));
  return { projects, resolve, task, clientFolder };
}

function write(folder: string, sessionId: string): string {
  mkdirSync(folder, { recursive: true });
  const file = join(folder, `${sessionId}.jsonl`);
  writeFileSync(file, "");
  return file;
}

// INF-14044: a crew task read whose Claude session file is not under its
// expected project folder walks no project folders on the main thread.
describe("a Claude crewmate's session file in its account's store", () => {
  it("is read from the worktree's own folders at once, and from any other folder only after a walk that runs after the read", async () => {
    const { projects, resolve, task, clientFolder } = claudeStore();
    const own = write(clientFolder, "9c1c2a4e-0000-4000-8000-000000000001");
    expect(resolve(task("t-own", "9c1c2a4e-0000-4000-8000-000000000001")).path).toBe(own);
    expect(walks).not.toHaveBeenCalled();

    const elsewhere = write(
      join(projects, "some-future-encoding"),
      "9c1c2a4e-0000-4000-8000-000000000002",
    );
    const moved = task("t-elsewhere", "9c1c2a4e-0000-4000-8000-000000000002");
    expect(resolve(moved)).toEqual({ backend: "claude", path: null });
    expect(walks).toHaveBeenCalledTimes(1);
    expect(await walks.mock.results[0]?.value).toBe(elsewhere);
    expect(resolve(moved)).toEqual({ backend: "claude", path: elsewhere });
    expect(walks).toHaveBeenCalledTimes(1);
  });

  it("walks once for a session that is gone, and still finds a file the client writes later under the worktree's folder", async () => {
    const { projects, resolve, task, clientFolder } = claudeStore();
    const gone = task("t-closed", "9c1c2a4e-0000-4000-8000-000000000003");
    expect(resolve(gone).path).toBeNull();
    expect(await walks.mock.results[0]?.value).toBeNull();
    for (let read = 0; read < 4; read++) expect(resolve(gone).path).toBeNull();
    expect(walks).toHaveBeenCalledTimes(1);

    const written = write(clientFolder, "9c1c2a4e-0000-4000-8000-000000000003");
    expect(resolve(gone).path).toBe(written);
    expect(walks).toHaveBeenCalledTimes(1);

    // A new session of the same task is searched for on its own.
    const renewed = write(
      join(projects, "some-future-encoding"),
      "9c1c2a4e-0000-4000-8000-000000000004",
    );
    const next = task("t-closed", "9c1c2a4e-0000-4000-8000-000000000004");
    expect(resolve(next).path).toBeNull();
    expect(walks).toHaveBeenCalledTimes(2);
    expect(await walks.mock.results[1]?.value).toBe(renewed);
    expect(resolve(next).path).toBe(renewed);
  });
});
