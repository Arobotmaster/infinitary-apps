/**
 * The list step's in-flight check (docs/outside-intake.md, "The list"): in-flight.mjs reads the
 * task record answers the list step saved with `infinitary-task-axi tasks ... > file` and names
 * the items live drafts and asks follow-ups, picks tasks and send tasks already hold.
 * The intent is INF-13758: INF-13753's list grepped those answers for `key:` lines, found no
 * in-flight task though 94 were live, and relisted 662 items. Every answer below has the shape
 * the command printed on the live record, with keys and statuses from that record and goals cut
 * to their first lines.
 */

import { describe, expect, it } from "vitest";
import { inFlightFrom, parseTaskAnswer } from "../scripts/intake/in-flight.mjs";

const answers = (files: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(files).map(([name, text]) => [name, parseTaskAnswer(text, name)]),
  );

const NONE = [
  "matching: 0",
  "tasks: 0 matching tasks",
  "help[1]: Run `infinitary-task-axi tasks --status live` to list open and active tasks",
].join("\n");

/** Every row has the same fields, so the command prints them as a table with no `key:` line. */
const DRAFTS_TABLE = [
  "shown: 2",
  "total: 2",
  "by_status:",
  "  open: 2",
  "tasks[2]{key,status,title,waiting}:",
  '  INF-13648,open,Outside intake drafts to send,"Waits for your Start · since Dec 14, 8:57 PM"',
  '  INF-13513,open,Outside intake drafts to send,"Waiting for INF-12470 · since Dec 14, 1:45 PM"',
  "help[1]: Run `infinitary-task-axi tasks --key <KEY>` for a task's overview",
].join("\n");

/**
 * The search matches goals too: a running task whose goal names the titles, a drafts follow-up
 * whose goal names its asks, and a dropped asks follow-up, as a list saved without --status holds.
 */
const ASKS_ROWS = [
  "shown: 4",
  "total: 4",
  "by_status:",
  "  running: 1",
  "  open: 2",
  "  dropped: 1",
  "tasks[4]:",
  "  - key: INF-13758",
  "    status: running",
  "    title: Intake list misses open in-flight intake tasks",
  "  - key: INF-13649",
  "    status: open",
  "    title: Outside intake asks",
  '    waiting: "Waits for your Start · since Dec 14, 8:59 PM"',
  "  - key: INF-13648",
  "    status: open",
  "    title: Outside intake drafts to send",
  '    waiting: "Waits for your Start · since Dec 14, 8:57 PM"',
  "  - key: INF-12159",
  "    status: dropped",
  "    title: Outside intake asks",
  "help[1]: Run `infinitary-task-axi tasks --key <KEY>` for a task's overview",
].join("\n");

/** An idle task is live but not open: `--status open` left INF-12293 out. */
const PICKS_TABLE = [
  "shown: 1",
  "total: 1",
  "tasks[1]{key,status,title,waiting}:",
  "  INF-12293,idle,Outside intake picks,waiting on you",
  "help[1]: Run `infinitary-task-axi tasks --key <KEY>` for a task's overview",
].join("\n");

const SEND_TABLE = [
  "shown: 1",
  "total: 1",
  "tasks[1]{key,status,title,waiting}:",
  "  INF-12470,idle,Send outside intake drafts,waiting on you",
  "help[1]: Run `infinitary-task-axi tasks --key <KEY>` for a task's overview",
].join("\n");

const goal = (key: string, text: string) =>
  [
    "field: goal",
    "as: text",
    "offset: 1",
    `length: ${text.length}`,
    `value: ${JSON.stringify(text)}`,
    `help[1]: Run \`infinitary-task-axi tasks --key ${key}\` for the task overview`,
  ].join("\n");

const LISTS = {
  "tasks-drafts-1": DRAFTS_TABLE,
  "tasks-asks-1": ASKS_ROWS,
  "tasks-picks-1": NONE,
  "tasks-send-1": NONE,
};

describe("in-flight.mjs, the items live intake tasks already hold", () => {
  it("names the four list reads first, each with --status live", () => {
    expect(inFlightFrom({}).reads).toEqual([
      {
        file: "tasks-drafts-1",
        command:
          'infinitary-task-axi tasks --status live --text "Outside intake drafts to send" --limit 100',
      },
      {
        file: "tasks-asks-1",
        command: 'infinitary-task-axi tasks --status live --text "Outside intake asks" --limit 100',
      },
      {
        file: "tasks-picks-1",
        command:
          'infinitary-task-axi tasks --status live --text "Outside intake picks" --limit 100',
      },
      {
        file: "tasks-send-1",
        command:
          'infinitary-task-axi tasks --status live --text "Send outside intake drafts" --limit 100',
      },
    ]);
  });

  it("finds follow-ups printed as a table, and only live tasks titled exactly so (INF-13753)", () => {
    const before = inFlightFrom(answers(LISTS));
    expect(before.reads.map((read) => read.command)).toEqual([
      "infinitary-task-axi tasks --key INF-13648 --field goal",
      "infinitary-task-axi tasks --key INF-13513 --field goal",
      "infinitary-task-axi tasks --key INF-13649 --field goal",
    ]);
    const after = inFlightFrom(
      answers({
        ...LISTS,
        "goal-INF-13648": goal(
          "INF-13648",
          "Items: 1539, 1540, 1541\n\nDrafts from the outside intake round INF-13629.",
        ),
        "goal-INF-13513": goal(
          "INF-13513",
          "Items: 1488\n\nDrafts from the outside intake round INF-13490.",
        ),
        "goal-INF-13649": goal(
          "INF-13649",
          "Items: 1540, 1541, 1553\n\nAsks from the outside intake round INF-13629.",
        ),
      }),
    );
    expect(after.reads).toEqual([]);
    expect(after.items).toEqual([1488, 1539, 1540, 1541, 1553]);
    expect(after.tasks.map((task) => task.key)).toEqual(["INF-13648", "INF-13513", "INF-13649"]);
    expect(after.handCheck).toEqual([]);
  });

  it("holds the items of the follow-ups an idle picks task took, though they closed", () => {
    const lists = { ...LISTS, "tasks-picks-1": PICKS_TABLE };
    const picks = goal(
      "INF-12293",
      'Show the asks of outside intake follow-ups INF-12159, INF-12128 and INF-12121 by docs/outside-intake.md, "The picks".',
    );
    const named = inFlightFrom(answers({ ...lists, "goal-INF-12293": picks }));
    expect(named.reads.map((read) => read.file)).toEqual([
      "goal-INF-13648",
      "goal-INF-13513",
      "goal-INF-13649",
      "goal-INF-12159",
      "goal-INF-12128",
      "goal-INF-12121",
    ]);
    const read = inFlightFrom(
      answers({
        ...lists,
        "goal-INF-13648": goal("INF-13648", "Items: 1539"),
        "goal-INF-13513": goal("INF-13513", "Items: 1488"),
        "goal-INF-13649": goal("INF-13649", "Items: 1553"),
        "goal-INF-12293": picks,
        "goal-INF-12159": goal(
          "INF-12159",
          "Items: 803, 804\n\nAsks from the outside intake round INF-12110.",
        ),
        "goal-INF-12128": goal(
          "INF-12128",
          "Items: 768\n\nAsks from the outside intake round INF-12066.",
        ),
        "goal-INF-12121": goal(
          "INF-12121",
          "Items: 655, 656\n\nAsks from the outside intake round INF-12060.",
        ),
      }),
    );
    expect(read.tasks.find((task) => task.key === "INF-12293")).toEqual({
      key: "INF-12293",
      title: "Outside intake picks",
      items: [655, 656, 768, 803, 804],
      from: ["INF-12159", "INF-12128", "INF-12121"],
    });
    expect(read.items).toEqual([655, 656, 768, 803, 804, 1488, 1539, 1553]);
    expect(read.handCheck).toEqual([]);
  });

  it("asks for a hand check of a live task whose goal and named follow-ups hold no Items line", () => {
    const send = goal(
      "INF-12470",
      'Post the reporter question from INF-12408\'s report on issue #994 (it did not reproduce on 0.8.16), by docs/outside-intake.md, "The send task", following d:d-2jfx2p.',
    );
    const result = inFlightFrom(
      answers({
        "tasks-drafts-1": [
          "shown: 1",
          "total: 1",
          "tasks[1]{key,status,title,waiting}:",
          '  INF-13186,open,Outside intake drafts to send,"Waiting for INF-12470 · since Dec 13, 7:40 PM"',
        ].join("\n"),
        "tasks-asks-1": NONE,
        "tasks-picks-1": NONE,
        "tasks-send-1": SEND_TABLE,
        "goal-INF-13186": goal(
          "INF-13186",
          "Draft and send, by docs/outside-intake.md, a needs-info reply on issue #1319.",
        ),
        "goal-INF-12470": send,
        "goal-INF-12408": goal(
          "INF-12408",
          "Outside request (#994): a dropped task's row keeps spinning in Tasks.",
        ),
      }),
    );
    expect(result.reads).toEqual([]);
    expect(result.items).toEqual([]);
    expect(result.handCheck).toEqual([
      { key: "INF-13186", title: "Outside intake drafts to send" },
      { key: "INF-12470", title: "Send outside intake drafts" },
    ]);
  });

  it("reads the next page a page names, and refuses a page whose read the app no longer keeps", () => {
    const token = "eyJjdXQiOiJkNzJkMDYyOS03MTA2LTQ4MTgtYjY1Yy1kODQ1MTE3MjMwOGQiLCJza2lwIjoyfQ";
    const first = DRAFTS_TABLE.replace("total: 2", `total: 4\nnext: ${token}`);
    expect(inFlightFrom(answers({ ...LISTS, "tasks-drafts-1": first })).reads[0]).toEqual({
      file: "tasks-drafts-2",
      command: `infinitary-task-axi tasks --next ${token} --limit 100`,
    });
    const stale = answers({
      ...LISTS,
      "tasks-drafts-1": first,
      "tasks-drafts-2":
        'result: "This list\'s earlier read is no longer retained. Read it again from its first page, without next."',
    });
    expect(() => inFlightFrom(stale)).toThrow(
      "tasks-drafts-2 holds no task list (This list's earlier read is no longer retained. Read it again from its first page, without next.): read it again from its first page",
    );
  });

  it("refuses an answer the command refused", () => {
    expect(() =>
      parseTaskAnswer('error: "Unknown flag: --json"\ncode: VALIDATION_ERROR', "tasks-asks-1"),
    ).toThrow("tasks-asks-1 holds a refused read (Unknown flag: --json): read it again");
  });
});
