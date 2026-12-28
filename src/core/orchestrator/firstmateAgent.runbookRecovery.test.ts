import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLAUDE_MODEL,
  claudeLogin,
  setupWithFlagship,
} from "../../../tests/helpers/firstmateFlagship";
import {
  decodeContext,
  type FakeSession,
  fakeClockEachTest,
  resumeOf,
  setup,
  tick,
  toolsOf,
} from "../../../tests/helpers/firstmateHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { inSeatCommands } from "../axi/appToolWords";
import { Runbooks } from "../runbooks/runbooks";
import type { SessionSpec } from "../session/session";
import { CUT_RECOVERY, FOLD_RECOVERY } from "./contextRecovery";
import type { FirstmateAgent } from "./firstmateAgent";

fakeClockEachTest();
afterEach(() => vi.restoreAllMocks());

const MINUTE = 60_000;
const RESOURCES_RUNBOOKS = join(__dirname, "../../../resources/runbooks");

async function turn(
  { agent, session }: { agent: FirstmateAgent; session: FakeSession },
  words: string,
) {
  await agent.converse(words);
  const context = decodeContext(session.prompts.at(-1) as string);
  session.emitTurnEnd("Noted.");
  session.resolveNextPrompt();
  await tick();
  return context;
}

function writePersonalRunbooks(
  entries: ReadonlyArray<readonly [id: string, name: string, body: string]>,
): string[] {
  const root = scratchDir("infinitary-runbook-recovery-");
  return entries.map(([id, name, body]) => {
    const folder = join(root, id);
    mkdirSync(folder);
    writeFileSync(
      join(folder, "runbook.json"),
      JSON.stringify({
        id,
        name,
        description: name,
        author: "Test team",
        version: "1.0.0",
        firstmate: "guide.md",
      }),
    );
    writeFileSync(join(folder, "guide.md"), body);
    return folder;
  });
}

async function readGuideViaCommand(specs: SessionSpec[], name: string): Promise<string> {
  const appCommand = specs.at(-1)?.tools.find((tool) => tool.name === "app_command");
  if (!appCommand) throw new Error("The first mate has no app_command tool.");
  return (
    await appCommand.run({
      command: `infinitary-app-axi state --read firstmate.guide --args '${JSON.stringify({ name })}'`,
    })
  ).text;
}

describe("runbook guide recovery (#1737)", () => {
  it("reminds the first mate which runbook guides it read when it recovers from a summary", async () => {
    const fixture = setup({
      runbooks: (settings) => new Runbooks(RESOURCES_RUNBOOKS, settings),
    });
    const { agent, session, specs } = fixture;
    expect((await turn(fixture, "How should we plan this change?")).recovery).toBeUndefined();
    const appState = toolsOf(specs).get("app_state");
    if (!appState) throw new Error("The first mate has no app_state tool.");
    const readGuide = async (name: string) =>
      (await appState.execute(`guide-${name}`, { read: "firstmate.guide", args: { name } }))
        .content[0]?.text ?? "";
    expect(await readGuide("Common workflows")).toContain('"guide":"sequences"');
    expect(await readGuide("sequences")).toContain('"guide":"sequences"');
    expect(await readGuide("plans")).toContain('"guide":"plans"');
    expect(await readGuide("architecture")).toContain("No runbook guide");
    expect((await turn(fixture, "Continue with the plan.")).recovery).toBeUndefined();

    session.emit({ type: "context_compacted" });
    const folded = await turn(fixture, "Where were we?");
    expect(folded.recovery).toBe(
      `${inSeatCommands(FOLD_RECOVERY)} Runbook guides read before the summary: sequences. Read any that still apply.`,
    );
    expect((await turn(fixture, "Continue.")).recovery).toBeUndefined();

    session.sessionId = "fm-session-renewed";
    await agent.rebind("second-account");
    expect((await turn(fixture, "Back to the plan.")).recovery).toBe(
      "Runbook guides read before the summary: sequences. Read any that still apply.",
    );
    expect((await turn(fixture, "What's next?")).recovery).toBeUndefined();
    session.sessionId = "fm-session-unrelated";
    await agent.rebind("third-account");
    expect((await turn(fixture, "A different question.")).recovery).toBeUndefined();
  });

  it("keeps the runbook reminder until a replacement conversation reads it, and clears it on reset", async () => {
    const fixture = setup({
      runbooks: (settings) => new Runbooks(RESOURCES_RUNBOOKS, settings),
    });
    const { agent, session, specs } = fixture;
    expect((await turn(fixture, "Start.")).recovery).toBeUndefined();
    const appState = toolsOf(specs).get("app_state");
    if (!appState) throw new Error("The first mate has no app_state tool.");
    expect(
      (
        await appState.execute("guide-sequences", {
          read: "firstmate.guide",
          args: { name: "sequences" },
        })
      ).content[0]?.text ?? "",
    ).toContain('"guide":"sequences"');

    session.emit({ type: "context_compacted" });
    expect((await turn(fixture, "Where were we?")).recovery).toContain("sequences");

    // Replaced before reading: the first new session never consumed the reminder.
    session.sessionId = "fm-session-replaced";
    await agent.rebind("second-account");
    session.sessionId = "fm-session-actual";
    await agent.rebind("third-account");
    expect((await turn(fixture, "Now this session takes over.")).recovery).toBe(
      "Runbook guides read before the summary: sequences. Read any that still apply.",
    );
    expect((await turn(fixture, "Next step.")).recovery).toBeUndefined();
    session.sessionId = "fm-session-later";
    await agent.rebind("fourth-account");
    expect((await turn(fixture, "Later session.")).recovery).toBeUndefined();

    // Purging the conversation before the recovery input is read drops the unread reminder.
    const latestAppState = toolsOf(specs.slice(-1)).get("app_state");
    if (!latestAppState) throw new Error("The rebound session has no app_state tool.");
    expect(
      (
        await latestAppState.execute("guide-sequences-again", {
          read: "firstmate.guide",
          args: { name: "sequences" },
        })
      ).content[0]?.text ?? "",
    ).toContain('"guide":"sequences"');
    session.emit({ type: "context_compacted" });
    await agent.reset();
    session.sessionId = "fm-session-after-reset";
    await agent.rebind("fifth-account");
    expect((await turn(fixture, "First turn after purge.")).recovery).toBeUndefined();
    session.emit({ type: "context_compacted" });
    expect((await turn(fixture, "Refold without rereading.")).recovery).toBe(
      inSeatCommands(FOLD_RECOVERY),
    );
    session.sessionId = "fm-session-after-purge-refold";
    await agent.rebind("sixth-account");
    expect((await turn(fixture, "New session after purge.")).recovery).toBeUndefined();
  });

  it("names the original runbook without rewriting command-like names after a summary", async () => {
    const checklist = "Import release checklist";
    const contents = "Review the column mapping before approving the import.";
    const folders = writePersonalRunbooks([
      ["plans", checklist, contents],
      [
        "personalize",
        "Saved workspace preferences",
        "Read the recorded layout before changing it.",
      ],
    ]);
    const fixture = setup({
      runbooks: (settings) => new Runbooks(RESOURCES_RUNBOOKS, settings, () => folders),
    });
    await turn(fixture, "What do I need to check before the import?");
    expect(await readGuideViaCommand(fixture.specs, checklist)).toContain(contents);
    expect(await readGuideViaCommand(fixture.specs, "personalize")).toContain(
      "Read the recorded layout",
    );
    fixture.session.emit({ type: "context_compacted" });

    const { recovery } = await turn(fixture, "Which checks still apply?");
    expect(recovery).toBe(
      `${inSeatCommands(FOLD_RECOVERY)} Runbook guides read before the summary: "Import release checklist", personalize. Read any that still apply.`,
    );
    const alias = typeof recovery === "string" ? recovery.match(/"([^"]+)"/)?.[1] : undefined;
    if (!alias) throw new Error("The reminder has no name to reread.");
    expect(await readGuideViaCommand(fixture.specs, alias)).toContain(contents);
  });

  it("keeps guide names through a late-turn cut and when Claude reopens the original before an answer", async () => {
    let lastRequestAt: number | undefined;
    const t = setupWithFlagship({
      claudeSeat: true,
      accounts: [claudeLogin()],
      availableModels: [CLAUDE_MODEL],
      usage: { lastRequestAt: () => lastRequestAt },
      runbooks: (settings) => new Runbooks(RESOURCES_RUNBOOKS, settings),
    });
    t.settings.setFirstmateModel(CLAUDE_MODEL);
    t.setHeadroom(claudeLogin().id, 80);
    await t.agent.converse("hello");
    const first = t.sessions[0] as FakeSession;
    first.cutForLateTurn = vi.fn(async () => {
      first.sessionId = "claude-cut";
      return true;
    });
    first.emitTurnEnd("Aye.");
    first.resolveNextPrompt();
    await tick();

    expect(await readGuideViaCommand(t.specs, "sequences")).toContain('"guide":"sequences"');
    lastRequestAt = Date.now() - 60 * MINUTE;
    await t.agent.converse("an hour on");
    const cutContext = decodeContext(first.prompts.at(-1) as string);
    expect(cutContext.recovery).toBe(inSeatCommands(CUT_RECOVERY));

    // The model read the cut input, then failed before answering in the copy.
    first.emitTurnFailed("Overloaded");
    first.resolveNextPrompt();
    await tick();
    lastRequestAt = Date.now();
    await t.agent.rebind(claudeLogin().id);
    vi.setSystemTime(Date.now() + 20 * MINUTE);
    t.agent.pokeInbox();
    await tick();

    expect(resumeOf(t.specs[1])).toEqual({ backend: "claude", sessionId: "claude-session" });
    const reopened = t.sessions[1] as FakeSession;
    const again = decodeContext(reopened.prompts[0] as string);
    expect(again).not.toHaveProperty("recovery");
    reopened.emitTurnEnd("Back.");
    reopened.resolveNextPrompt();
    await tick();

    reopened.emit({ type: "context_compacted" });
    const folded = await turn({ agent: t.agent, session: reopened }, "Where were we?");
    expect(folded.recovery).toBe(
      `${inSeatCommands(FOLD_RECOVERY)} Runbook guides read before the summary: sequences. Read any that still apply.`,
    );
  });

  it("hands a new conversation guides read after a summary and guides read without one", async () => {
    const folders = writePersonalRunbooks([
      ["alpha", "Alpha guide", "Alpha body."],
      ["beta", "Beta guide", "Beta body."],
    ]);
    const fixture = setup({
      runbooks: (settings) => new Runbooks(RESOURCES_RUNBOOKS, settings, () => folders),
    });
    const { agent, session, specs } = fixture;

    // Never summarized: new conversation gets the guide without saying "before the summary".
    await turn(fixture, "Start without a fold.");
    expect(await readGuideViaCommand(specs, "alpha")).toContain("Alpha body.");
    session.sessionId = "fm-session-no-fold-1";
    await agent.rebind("second-account");
    session.sessionId = "fm-session-no-fold-2";
    await agent.rebind("third-account");
    const afterNoFold = await turn(fixture, "Take over after no summary.");
    expect(afterNoFold.recovery).toBe(
      "Runbook guides read earlier: alpha. Read any that still apply.",
    );
    expect((await turn(fixture, "Second turn.")).recovery).toBeUndefined();

    // Summarized, reminder read, then another guide read before handing off.
    expect(await readGuideViaCommand(specs, "alpha")).toContain("Alpha body.");
    session.emit({ type: "context_compacted" });
    expect((await turn(fixture, "After fold.")).recovery).toBe(
      `${inSeatCommands(FOLD_RECOVERY)} Runbook guides read before the summary: alpha. Read any that still apply.`,
    );
    expect(await readGuideViaCommand(specs, "beta")).toContain("Beta body.");
    session.sessionId = "fm-session-after-fold-and-read";
    await agent.rebind("fourth-account");
    const handoff = await turn(fixture, "Take over after fold and extra read.");
    expect(handoff.recovery).toBe(
      "Runbook guides read earlier: alpha, beta. Read any that still apply.",
    );
    expect((await turn(fixture, "Already told.")).recovery).toBeUndefined();
  });

  it("lists only guides read since the previous summary plus unread reminders", async () => {
    const folders = writePersonalRunbooks([
      ["alpha", "Alpha guide", "Alpha body."],
      ["beta", "Beta guide", "Beta body."],
      ["gamma", "Gamma guide", "Gamma body."],
    ]);
    const fixture = setup({
      runbooks: (settings) => new Runbooks(RESOURCES_RUNBOOKS, settings, () => folders),
    });
    const { session, specs } = fixture;
    await turn(fixture, "Start.");

    expect(await readGuideViaCommand(specs, "alpha")).toContain("Alpha body.");
    session.emit({ type: "context_compacted" });
    expect((await turn(fixture, "First summary.")).recovery).toBe(
      `${inSeatCommands(FOLD_RECOVERY)} Runbook guides read before the summary: alpha. Read any that still apply.`,
    );

    // Second summary omits already-reminded alpha and lists only newly read beta.
    expect(await readGuideViaCommand(specs, "beta")).toContain("Beta body.");
    session.emit({ type: "context_compacted" });
    expect((await turn(fixture, "Second summary.")).recovery).toBe(
      `${inSeatCommands(FOLD_RECOVERY)} Runbook guides read before the summary: beta. Read any that still apply.`,
    );

    // Third summary with no new reads omits the runbook reminder altogether.
    session.emit({ type: "context_compacted" });
    expect((await turn(fixture, "Third summary.")).recovery).toBe(inSeatCommands(FOLD_RECOVERY));

    // Unread reminder survives into the next summary alongside newly read guides.
    expect(await readGuideViaCommand(specs, "alpha")).toContain("Alpha body.");
    session.emit({ type: "context_compacted" });
    expect(await readGuideViaCommand(specs, "gamma")).toContain("Gamma body.");
    session.emit({ type: "context_compacted" });
    expect((await turn(fixture, "Summary carrying unread.")).recovery).toBe(
      `${inSeatCommands(FOLD_RECOVERY)} Runbook guides read before the summary: alpha, gamma. Read any that still apply.`,
    );
  });

  it("suppresses unread summary guide names during a late-turn cut and keeps them for the next summary", async () => {
    let lastRequestAt: number | undefined;
    const t = setupWithFlagship({
      claudeSeat: true,
      accounts: [claudeLogin()],
      availableModels: [CLAUDE_MODEL],
      usage: { lastRequestAt: () => lastRequestAt },
      runbooks: (settings) => new Runbooks(RESOURCES_RUNBOOKS, settings),
    });
    t.settings.setFirstmateModel(CLAUDE_MODEL);
    t.setHeadroom(claudeLogin().id, 80);
    await t.agent.converse("hello");
    const first = t.sessions[0] as FakeSession;
    first.cutForLateTurn = vi.fn(async () => {
      first.sessionId = "claude-cut";
      return true;
    });
    first.emitTurnEnd("Aye.");
    first.resolveNextPrompt();
    await tick();

    expect(await readGuideViaCommand(t.specs, "sequences")).toContain('"guide":"sequences"');
    first.emit({ type: "context_compacted" });
    lastRequestAt = Date.now() - 60 * MINUTE;
    await t.agent.converse("an hour on");
    const cutContext = decodeContext(first.prompts.at(-1) as string);
    expect(cutContext.recovery).toBe(inSeatCommands(FOLD_RECOVERY));
    first.emit({ type: "late_cut", outcome: "answered" });
    first.emitTurnEnd("Back.");
    first.resolveNextPrompt();
    await tick();

    lastRequestAt = Date.now();
    expect((await turn({ agent: t.agent, session: first }, "Next ordinary turn.")).recovery).toBe(
      undefined,
    );
    first.emit({ type: "context_compacted" });
    expect((await turn({ agent: t.agent, session: first }, "Next summary.")).recovery).toBe(
      `${inSeatCommands(FOLD_RECOVERY)} Runbook guides read before the summary: sequences. Read any that still apply.`,
    );
  });

  it("skips recording a guide when formatting its text fails", async () => {
    const folders = writePersonalRunbooks([
      ["broken-format", "Broken format guide", 'Run spawn_crewmate with args {"title": malformed}'],
    ]);
    const fixture = setup({
      runbooks: (settings) => new Runbooks(RESOURCES_RUNBOOKS, settings, () => folders),
    });
    await turn(fixture, "Read the broken guide.");
    const reply = await readGuideViaCommand(fixture.specs, "broken-format");
    expect(reply).toContain("could not answer");

    fixture.session.emit({ type: "context_compacted" });
    expect((await turn(fixture, "After fold.")).recovery).toBe(inSeatCommands(FOLD_RECOVERY));
  });

  it("falls back to the quoted lookup name when a runbook id exceeds guideArgs", async () => {
    const longId = `long-${"segment-".repeat(21)}id`;
    expect(longId.length).toBeGreaterThan(160);
    const shortName = "Long id checklist";
    const body = "Verify the long-id runbook body.";
    const folders = writePersonalRunbooks([[longId, shortName, body]]);
    const fixture = setup({
      runbooks: (settings) => new Runbooks(RESOURCES_RUNBOOKS, settings, () => folders),
    });
    await turn(fixture, "Read the long-id guide.");
    expect(await readGuideViaCommand(fixture.specs, shortName)).toContain(body);

    fixture.session.emit({ type: "context_compacted" });
    const { recovery } = await turn(fixture, "After fold.");
    expect(recovery).toBe(
      `${inSeatCommands(FOLD_RECOVERY)} Runbook guides read before the summary: "Long id checklist". Read any that still apply.`,
    );
    const alias = typeof recovery === "string" ? recovery.match(/"([^"]+)"/)?.[1] : undefined;
    if (!alias) throw new Error("The reminder has no name to reread.");
    expect(await readGuideViaCommand(fixture.specs, alias)).toContain(body);
  });
});
