import { expect, test } from "vitest";
import { answerTaskAxiCommand } from "../../../src/core/axi/cli";
import { type ShareReply, shareAxi } from "../../../src/core/axi/shareCommands";
import { SYNC_CAP_MS } from "../../../src/core/jobs/jobManager";
import type { ShareAnswer } from "../../../src/core/listings/shareCommand";
import { renderWake } from "../../../src/core/orchestrator/wakes";
import { backgroundJobReceipt } from "../../../src/core/pi/bashWords";
import { SHARE_COMMAND } from "../../../src/shared/listingShare";
import { frameServedInput } from "../../../src/shared/servedFrame";
import type { ScenarioAnswer } from "../mockProvider";
import { cardTitles, SHARE_ASKED, shareItem } from "./shareItem";

/**
 * INF-20769: on two loaded Linux runs, `share-from-app.spec.ts`'s share asked
 * in words showed "Tokyo is not ready to share" with `cp: cannot stat ''`.
 * Its script read the panel's folder from the list inside the copy, and a
 * list that outlasts the shell's limit names no folder yet. Hold that answer
 * back in both ways it can be late, at the stand-in's own boundary and in the
 * share command's own words, without Electron or a clock; the journey still
 * owns the share itself.
 */
const FOLDER = "/tmp/infinitary-share-app-Xk2/workspace/panels/tokyo-clock";
const LIST = `${SHARE_COMMAND} list`;
const STATUS = `${SHARE_COMMAND} status`;
const LISTED: ShareAnswer = {
  data: {
    items: [
      { kind: "panel", id: "tokyo-clock", name: "Tokyo", folder: FOLDER },
      {
        kind: "runbook",
        id: "reading-desk",
        name: "Reading desk",
        folder: "/tmp/infinitary-share-app-Xk2/workspace/runbooks/reading-desk",
      },
    ],
  },
};

test("a share asked in words waits for a list the app still reads, then copies the folder it names", async () => {
  const crewmate = askedInWords();
  expect(crewmate.next()).toEqual(bash(LIST));
  crewmate.result(await printed(["list"], { kind: "running", command: "list" }));
  expect(crewmate.next()).toEqual(bash(STATUS));
  crewmate.result(await printed(["status"], { kind: "busy", command: "list" }));
  expect(crewmate.next()).toEqual(bash(STATUS));
  crewmate.result(await printed(["status"], { kind: "earlier", command: "list", answer: LISTED }));
  await draftsTheCopy(crewmate);
});

test("a share asked in words lists again once a list that became a background job has ended", async () => {
  const crewmate = askedInWords();
  expect(crewmate.next()).toEqual(bash(LIST));
  crewmate.result(backgroundJobReceipt("d869b7d0"));
  expect(crewmate.next()).toEqual({ text: "" });
  crewmate.said(
    frameServedInput([
      {
        kind: "wake",
        origin: "agent",
        body: renderWake({
          facts: {
            kind: "job-exit",
            to: "crewmate",
            jobId: "d869b7d0",
            command: LIST,
            exitCode: 0,
            durationMs: SYNC_CAP_MS + 1000,
            tail: await printed(["list"], { kind: "running", command: "list" }),
          },
        }),
      },
    ]).text,
  );
  expect(crewmate.next()).toEqual(bash(LIST));
  crewmate.result(await printed(["list"], { kind: "earlier", command: "list", answer: LISTED }));
  await draftsTheCopy(crewmate);
});

type Crewmate = ReturnType<typeof askedInWords>;

/** The rest of the share once the list is read: the copy of the named folder, its draft and its card. */
async function draftsTheCopy(crewmate: Crewmate) {
  const command = commandOf(crewmate.next());
  expect(command.split(" && ")[0]).toBe(`cp -R '${FOLDER}' ./tokyo-clock`);
  expect(command).toContain(`${SHARE_COMMAND} draft --folder "$PWD/tokyo-clock"`);
  crewmate.result(
    await printed(
      ["draft", "--folder", FOLDER, "--name", "Tokyo", "--description", "Time", "--license", "MIT"],
      { kind: "answer", answer: { data: { ask: "wa1f2e3d4c5b6a" } } },
    ),
  );
  expect(crewmate.next()).toMatchObject({
    calls: [{ name: "emit_card", args: { title: cardTitles.ask("Tokyo") } }],
  });
  crewmate.result("Card shown.");
  expect(crewmate.next()).toMatchObject({ calls: [{ name: "report" }] });
}

/** The crewmate of the task the scripted first mate starts for the words, in the messages shape its Pi seat sends. */
function askedInWords() {
  const answerer = shareItem();
  const messages: { role: string; content: unknown }[] = [];
  let last: ScenarioAnswer | undefined;
  const ask = (isFirstmate: boolean) => {
    const body = JSON.stringify({ messages });
    last = answerer({
      body,
      isFirstmate,
      wantsStream: true,
      latestUserTail: body,
      hasToolResults: messages.length > 1,
      anthropicMessages: false,
      port: 0,
    });
    return last;
  };
  const said = (content: string) => messages.push({ role: "user", content });
  said(SHARE_ASKED);
  const started = ask(true);
  const spawn = started && "calls" in started ? started.calls[0] : undefined;
  if (spawn?.name !== "spawn_crewmate") throw new Error("The first mate starts the share");
  messages.length = 0;
  said(`${spawn.args.user_words}\n\nGoal: ${spawn.args.goal}`);
  return {
    said,
    next: () => ask(false),
    result: (text: string) => {
      if (!last || !("calls" in last)) throw new Error("Expected a tool call");
      const [call] = last.calls;
      if (!call || last.calls.length > 1) throw new Error("Expected one tool call");
      const id = `tool-${messages.length}`;
      messages.push(
        {
          role: "assistant",
          content: [{ type: "tool_use", id, name: call.name, input: call.args }],
        },
        { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: text }] },
      );
    },
  };
}

function bash(command: string): ScenarioAnswer {
  return { calls: [{ name: "bash", args: { command } }] };
}

function commandOf(answer: ScenarioAnswer | undefined): string {
  const call = answer && "calls" in answer ? answer.calls[0] : undefined;
  if (call?.name !== "bash") throw new Error("Expected a shell command");
  return call.args.command;
}

/** A share command as Pi's shell prints it: its exit line, then what the command printed for `reply`. */
async function printed(argv: string[], reply: ShareReply): Promise<string> {
  const command = shareAxi("test", async () => ({ call: async () => reply }));
  const outcome = await answerTaskAxiCommand(command, argv);
  if (!outcome) throw new Error(`${argv.join(" ")} is not a share command`);
  return `exit ${outcome.exitCode}\n${outcome.stdout}`;
}
