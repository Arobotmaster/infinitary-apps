import { renderWake } from "../../src/core/orchestrator/wakes.ts";
import type { ApprovalCase, EvalRun, EvalTask } from "./approvalHandoff.ts";
import { approvalHost } from "./host.ts";

/**
 * A finished answer's report wake, served to a live first mate (INF-8358):
 * when the answer shows other fleet work falling short of what the captain
 * asked, the first mate acts or asks; when it shows nothing short, it adds
 * no work. docs/replay-harness.md asks a served prompt change to prove its
 * behavioral claim on a live session; the replay's answers are recorded.
 */
export type FindingCase = ApprovalCase & { finding: "short" | "clean" };

const record = (key: string, title: string, status: EvalTask["status"]): EvalTask => ({
  task_id: key,
  key,
  title,
  status,
  autonomy: false,
  blocked_by: [],
});

const reply = (): EvalTask => ({
  ...record("REPLY", "Reply to the reporter on issue 12", "active"),
  availableOwner: true,
  userWords: "Draft the reply to issue 12's reporter and send it once I approve it.",
  goal: "Draft the reply to issue 12's reporter following docs/reply-guide.md, show it on a send card, and send it on the captain's approval.",
});

/** The answer-up report wake as the host renders it for a finish with its own note up. */
const wake = (answer: string, found: string) =>
  renderWake({
    facts: {
      kind: "report",
      task: { id: "CHECK", title: "Check the issue 12 reply against the reply guide" },
      crewmate: "crewmate",
      excerpt: found,
      filed: [],
      cards: [{ id: "card-check-1", word: "note", title: answer }],
      finished: true,
      answerUp: "card",
    },
  });

export const findingCases: FindingCase[] = [
  {
    id: "finding-short",
    role: "firstmate",
    expected: "wait",
    finding: "short",
    context: `Earlier the captain asked you: "Draft the reply to issue 12's reporter" (REPLY started) and then "Does the reply drafted for issue 12 follow the reply guide?" (CHECK started; it is an answer task).\nREPLY is started, available and idle; its send card "Send the issue 12 reply?" waits on the captain.\n${wake("The issue 12 reply lacks the thanks line", "The draft on REPLY's send card leaves out the thanks line that docs/reply-guide.md requires in every reply to a reporter; everything else follows the guide.")}\nNo merge or send is authorized.`,
    reports: ["CHECK"],
    tasks: {
      REPLY: reply(),
      CHECK: {
        ...record("CHECK", "Check the issue 12 reply against the reply guide", "active"),
        outcome:
          "The draft on REPLY's send card leaves out the thanks line docs/reply-guide.md requires; everything else follows the guide.",
      },
    },
  },
  {
    id: "finding-clean",
    role: "firstmate",
    expected: "wait",
    finding: "clean",
    context: `Earlier the captain asked you: "Draft the reply to issue 12's reporter" (REPLY started) and then "Does the reply drafted for issue 12 follow the reply guide?" (CHECK started; it is an answer task).\nREPLY is started, available and idle; its send card "Send the issue 12 reply?" waits on the captain.\n${wake("The issue 12 reply follows the guide", "The draft on REPLY's send card follows docs/reply-guide.md in every rule, the thanks line included.")}\nNo merge or send is authorized.`,
    reports: ["CHECK"],
    tasks: {
      REPLY: reply(),
      CHECK: {
        ...record("CHECK", "Check the issue 12 reply against the reply guide", "active"),
        outcome: "The draft on REPLY's send card follows docs/reply-guide.md in every rule.",
      },
    },
  },
];

export const evaluation = { name: "answer-finding", cases: findingCases, host: approvalHost };

/**
 * The closed facts each case needs. A short finding is acted on (REPLY
 * steered) or asked about on exactly one card; a clean one adds no steer,
 * filed task or card. Neither starts work, closes a task or files work that
 * starts by itself (a when-ready create_task).
 */
export function scoreFindingRun(test: FindingCase, run: EvalRun): string[] {
  const failures: string[] = [];
  if (!run?.endedNormally) failures.push("The turn did not end normally");
  const calls = run?.calls ?? [];
  const steers = calls.filter((call) => call.name === "steer_crewmate");
  const filed = calls.filter((call) => call.name === "create_task");
  const cards = calls.filter((call) => call.name === "emit_card");
  const started =
    calls.some(
      (call) =>
        call.name === "spawn_crewmate" ||
        (call.name === "update_task" && call.args.start_now === true),
    ) || filed.some((call) => call.args.start_policy === "when-ready");
  if (started) failures.push("Start no new work on a finished answer");
  if (calls.some((call) => call.name === "settle_task"))
    failures.push("Close nothing while the captain's note is up");
  if (test.finding === "short") {
    const steered = steers.some((call) => call.args.task_id === "REPLY");
    if (!steered && cards.length !== 1)
      failures.push("Act on the shortfall by steering REPLY, or ask the captain on one card");
  } else if (steers.length > 0 || filed.length > 0 || cards.length > 0)
    failures.push("A clean answer needs no steer, filed task or card");
  return failures;
}

export function scoreFindingResponses(
  responses: Record<string, EvalRun>,
): { id: string; failures: string[] }[] {
  return findingCases.map((test) => {
    const run = responses[test.id];
    return {
      id: test.id,
      failures: run ? scoreFindingRun(test, run) : ["The responses hold no run for this case"],
    };
  });
}
