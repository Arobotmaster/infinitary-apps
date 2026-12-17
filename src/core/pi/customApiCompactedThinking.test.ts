import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Type } from "typebox";
import { afterEach, describe, expect, it } from "vitest";
import {
  type BindingMessagesServer,
  type BindingRequest,
  startBindingMessages,
} from "../../../tests/helpers/bindingClaudeMessages";
import type { SessionEvent } from "../session/session";
import { boundTool } from "../session/tools";
import { input, vault } from "./customApiAccountsFixture";
import { createPiSessionFactory } from "./session";

/**
 * Outside issue #1393: on a custom Anthropic Messages connection, a long
 * crewmate run worked until its first automatic compaction, and then every
 * request failed with Claude's refusal of a thinking block "bound to a
 * different conversation", on every retry and after reopening the record.
 * The run must go on after compaction.
 */

const servers: BindingMessagesServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

const prose = readFileSync(join(__dirname, "../../../docs/architecture.md"), "utf8");
/** One part of a real document, 16 KB, so a 64,000-token window compacts partway through. */
function part(k: number): string {
  let text = "";
  while (text.length < 32_000) text += prose;
  const start = (k * 997) % (text.length - 16_000);
  return `Part ${k}:\n${text.slice(start, start + 16_000)}`;
}

async function runPastCompaction(model: string, profile: string) {
  const lab = await startBindingMessages({ tool: "session_read", calls: 16 });
  servers.push(lab);
  const world = vault();
  const draft = world.vault.customPrepare({
    ...input(lab.baseUrl, "anthropic-messages"),
    models: [{ id: model, context: 64_000, output: 16_000, reasoningProfile: profile }],
  });
  await world.vault.customCheck(draft.draftId ?? "", model);
  const account = await world.vault.customSave(draft.draftId ?? "", false);
  const runtime = await world.vault.runtimeFor(account.id);
  const factory = createPiSessionFactory({ agentDir: join(world.paths.userData, "agent") });
  const open = (resume?: ReturnType<Awaited<ReturnType<typeof factory.open>>["resume"]>) =>
    factory.open({
      machine: "local",
      owner: "synthetic-session",
      cwd: world.paths.userData,
      binding: { backend: "pi", accountId: account.id, runtime },
      model: { provider: account.providerId, id: model },
      thinking: { level: "medium" },
      instructions: { base: "Synthetic session instruction" },
      builtins: "none",
      tools: [
        boundTool({
          name: "session_read",
          label: "Synthetic read",
          description: "Read one part of a document",
          parameters: Type.Object({ part: Type.Number() }),
          run: ({ part: k }) => ({ text: part(k) }),
        }),
      ],
      shape: {
        turns: "rolling",
        record: { dir: join(world.paths.userData, "sessions"), ...(resume ? { resume } : {}) },
      },
    });
  const checked = lab.requests.length;
  const events: SessionEvent[] = [];
  const session = await open();
  session.subscribe((event) => events.push(event));
  await session.prompt("Read every part with session_read, then say so.");
  const resume = session.resume();
  session.dispose();
  await session.closed();
  // The record reopened on the same connection, as after an app restart.
  const reopened = await open(resume);
  reopened.subscribe((event) => events.push(event));
  try {
    await reopened.prompt("Read every part again with session_read.");
  } finally {
    reopened.dispose();
    await reopened.closed();
  }
  return { events, work: lab.requests.slice(checked) };
}

const turns = (work: BindingRequest[]) => work.filter((request) => request.kind === "turn");

describe("a custom Messages connection's rolling session past its compaction", () => {
  it("goes on with adaptive thinking, sending no thinking signed before the summary", async () => {
    const { events, work } = await runPastCompaction(
      "claude-opus-5-5",
      "anthropic/claude-opus-5-5",
    );
    const summary = work.findIndex((request) => request.kind === "summary");
    expect(summary).toBeGreaterThan(0);
    expect(events.filter((event) => event.type === "turn_failed")).toEqual([]);
    expect(work.map((request) => request.status).filter((status) => status !== 200)).toEqual([]);
    // Two prompts of 16 reads, then words: every turn the server answered.
    expect(turns(work)).toHaveLength(34);
    const before = new Set(work.slice(0, summary).map((request) => request.n));
    const after = turns(work.slice(summary + 1));
    for (const request of after) {
      expect(request.thinking.filter((block) => before.has(block.issuedBy ?? 0))).toEqual([]);
      expect(request.thinking.every((block) => block.bound)).toBe(true);
    }
    // Thinking produced after the summary is sent back on the next request.
    const [first, next] = after;
    expect(next?.thinking.map((block) => block.issuedBy)).toContain(first?.n);
  }, 60_000);

  it("keeps budget thinking, whose final tool turn must start with it, unchanged", async () => {
    const { events, work } = await runPastCompaction(
      "claude-opus-4-5",
      "anthropic/claude-opus-4-5",
    );
    const summary = work.findIndex((request) => request.kind === "summary");
    expect(summary).toBeGreaterThan(0);
    expect(events.filter((event) => event.type === "turn_failed")).toEqual([]);
    const before = new Set(work.slice(0, summary).map((request) => request.n));
    const [first] = turns(work.slice(summary + 1));
    expect(first?.body.thinking).toMatchObject({ type: "enabled" });
    expect(
      first?.thinking.filter((block) => before.has(block.issuedBy ?? 0)).length,
    ).toBeGreaterThan(0);
  }, 60_000);
});
