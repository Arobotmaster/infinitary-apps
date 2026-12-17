import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { writeMockClaudeClient } from "../../../tests/e2e/mockClaudeClient";
import { type StubApi, startStubApi } from "../../../tests/helpers/anthropicDialect";
import { crewmateToolDelegate } from "../../../tests/helpers/crewmateToolDelegate";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { crewmateSessionSpec } from "../orchestrator/crewSession";
import { appPathsFor, crewmateTempDir } from "../paths";
import { LOCAL_MACHINE_ID } from "../session/session";
import { SessionRecordStore } from "../storage/sessionRecordStore";
import { resolveClaudeExecutable } from "./claudeCli";
import { CLAUDE_MODEL_PROVIDER, type ClaudeQueryFactory } from "./claudeQueryCore";
import { resetStoreLeasesForTest } from "./claudeStoreLease";
import { createClaudeSessionFactory } from "./session";

// Two client starts of one short turn each, as `claudeCommandTimeLimit.integration.test.ts`
// measured them on the Mac: 20 s holds both with room.
vi.setConfig({ testTimeout: 20_000 });

/**
 * INF-13003's finding 2, approved by the captain: a Claude crewmate's client
 * keeps its own scratch in its task's temporary folder, which the task's close
 * removes (docs/task-retention.md). Claude Code keeps that scratch in
 * `<CLAUDE_CODE_TMPDIR or /tmp>/claude-<uid>` and never removes it; the done
 * tasks' scratch a disk look found there measured 30.5 GB.
 *
 * A crewmate opened through Claude's factory the way the supervisor opens it
 * runs one real turn on the client the product would run, boxed by the e2e
 * stub, which keeps a scratch folder the app names inside its HOME. The
 * task's temporary folder then holds the client's `claude-<uid>`, and the
 * box's own folder none. A control with the variable taken out shows the
 * case would see the client's default: its scratch lands in the box's folder.
 */

const MODEL = "claude-haiku-4-5";
const TASK = "task-scratch";
const CLIENT_SCRATCH = `claude-${process.getuid?.() ?? 0}`;

let api: StubApi;

beforeAll(async () => {
  api = await startStubApi();
});

afterAll(async () => {
  await api.close();
});

const stores: SessionRecordStore[] = [];

afterEach(async () => {
  resetStoreLeasesForTest();
  await Promise.all(stores.splice(0).map((store) => store.flushed()));
});

async function crewmateTurn(sdkQuery?: ClaudeQueryFactory) {
  const home = scratchDir("infinitary-claude-crew-scratch-");
  const client = resolveClaudeExecutable();
  const stub = writeMockClaudeClient(home, {
    turns: { baseUrl: api.url, maxRetries: 0, ...(client ? { client } : {}) },
  });
  const cwd = join(home, "worktrees", TASK);
  mkdirSync(cwd, { recursive: true });
  const paths = appPathsFor(join(home, "app"));
  const temp = crewmateTempDir(paths, TASK);
  mkdirSync(temp, { recursive: true });
  const env = { PATH: process.env.PATH ?? "", HOME: home, INFINITARY_CLAUDE_CLI: stub };
  const factory = createClaudeSessionFactory({
    configDir: join(home, ".claude"),
    env: () => env,
    clock: { now: () => Date.now(), register: () => () => {} },
    log: () => {},
    records: (dir) => {
      const store = new SessionRecordStore(dir);
      stores.push(store);
      return store;
    },
    ...(sdkQuery ? { query: sdkQuery } : {}),
  });
  const spec = crewmateSessionSpec(
    paths,
    {
      ...crewmateToolDelegate(),
      taskId: TASK,
      machineId: LOCAL_MACHINE_ID,
      cwd,
      tempDir: temp,
      model: { provider: CLAUDE_MODEL_PROVIDER, id: MODEL },
    },
    { backend: "claude", accountId: "acct_claude_scratch" },
  );
  const session = await factory.open(spec);
  await session.prompt("Say aye.");
  session.dispose();
  await session.closed();
  return { temp, boxed: join(home, ".claude-client-tmp") };
}

/** The SDK's query with the scratch setting taken out of the environment it is handed. */
const withClientDefault: ClaudeQueryFactory = ({ prompt, options }) => {
  const env = { ...options.env };
  delete env.CLAUDE_CODE_TMPDIR;
  return query({ prompt, options: { ...options, env } });
};

describe("a Claude crewmate's own scratch", () => {
  it("lands in its task's temporary folder, which the task's close removes", async () => {
    const crewmate = await crewmateTurn();
    expect(existsSync(join(crewmate.temp, CLIENT_SCRATCH)), "the task's folder holds it").toBe(
      true,
    );
    expect(existsSync(join(crewmate.boxed, CLIENT_SCRATCH)), "the shared folder holds none").toBe(
      false,
    );

    const control = await crewmateTurn(withClientDefault);
    expect(existsSync(join(control.temp, CLIENT_SCRATCH))).toBe(false);
    expect(existsSync(join(control.boxed, CLIENT_SCRATCH))).toBe(true);
  });
});
