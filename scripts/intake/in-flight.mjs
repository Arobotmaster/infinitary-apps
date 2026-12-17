/**
 * Which outside items are already in flight (docs/outside-intake.md, "The list"), from the task
 * record answers the list step saved with `infinitary-task-axi tasks ... > file`. It never prints
 * a goal: a follow-up's goal can quote a stranger.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { decode } from "@toon-format/toon";

/**
 * The titles whose live tasks hold items in flight, and the file each title's list is saved to.
 * A picks or send task's goal names by key the follow-ups it took, which the first mate dropped
 * when it filed the task, so their `Items:` lines stay in flight while it is live.
 */
export const IN_FLIGHT_TITLES = [
  { title: "Outside intake drafts to send", file: "tasks-drafts", takes: false },
  { title: "Outside intake asks", file: "tasks-asks", takes: false },
  { title: "Outside intake picks", file: "tasks-picks", takes: true },
  { title: "Send outside intake drafts", file: "tasks-send", takes: true },
];

/** `--status live`, since an idle task, such as a picks task waiting on its card, is not `open`. */
const LIST_READ = (title) => `infinitary-task-axi tasks --status live --text "${title}" --limit 100`;
const CLOSED = new Set(["done", "dropped"]);
const ANSWER_FILE = /^(?:tasks-(?:drafts|asks|picks|send)-\d+|goal-[A-Z][A-Z0-9]*-\d+)$/;

/** One saved `infinitary-task-axi tasks` answer, decoded; an unreadable or refused one throws. */
export function parseTaskAnswer(text, file = "answer") {
  let value;
  try {
    value = decode(text.trim());
  } catch (error) {
    throw new Error(`${file} is not a saved infinitary-task-axi answer: ${error.message}`);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${file} is not a saved infinitary-task-axi answer: read it again`);
  }
  if ("error" in value) throw new Error(`${file} holds a refused read (${value.error}): read it again`);
  return value;
}

/** A list answer's rows. With no match the answer's `tasks` is a sentence, not a list. */
function rowsOf(answer, file) {
  if (Array.isArray(answer.tasks)) return answer.tasks;
  if (answer.matching === 0 || answer.total === 0) return [];
  const said = typeof answer.result === "string" ? ` (${answer.result})` : "";
  throw new Error(`${file} holds no task list${said}: read it again from its first page`);
}

/** A goal answer's text, or null when the record holds no task by that key. */
function goalOf(answer, file) {
  if (answer.field === "goal" && typeof answer.value === "string") return answer.value;
  if (answer.matching === 0) return null;
  throw new Error(`${file} holds no goal: read it again with --field goal`);
}

/** The numbers on a goal's first line when it is the `Items:` line, else null. */
export function itemsLine(goal) {
  const first = (goal ?? "").split("\n", 1)[0].trim();
  const line = first.match(/^Items:(.*)$/);
  return line ? (line[1].match(/\d+/g) ?? []).map(Number) : null;
}

/**
 * The items in flight from the saved answers, keyed by file name: `tasks-<kind>-<page>` list reads
 * and `goal-<KEY>` goal reads. `reads` names each read still to save, in order; `handCheck` each
 * live task whose goal holds no `Items:` line and names no follow-up that holds one.
 */
export function inFlightFrom(answers) {
  const reads = [];
  const live = new Map();
  for (const { title, file, takes } of IN_FLIGHT_TITLES) {
    let command = LIST_READ(title);
    for (let page = 1; ; page++) {
      const name = `${file}-${page}`;
      if (!(name in answers)) {
        reads.push({ file: name, command });
        break;
      }
      const answer = answers[name];
      for (const row of rowsOf(answer, name)) {
        const kind = IN_FLIGHT_TITLES.find((entry) => entry.title === row.title);
        if (!kind || CLOSED.has(row.status) || live.has(row.key)) continue;
        live.set(row.key, { key: row.key, title: row.title, takes: kind.takes });
      }
      if (!answer.next) break;
      if (!/^[A-Za-z0-9_=-]+$/.test(String(answer.next))) throw new Error(`${name} holds a next page this script cannot name`);
      command = `infinitary-task-axi tasks --next ${answer.next} --limit 100`;
    }
  }

  const goal = (key) => {
    const name = `goal-${key}`;
    if (!(name in answers)) {
      if (!reads.some((read) => read.file === name)) reads.push({ file: name, command: `infinitary-task-axi tasks --key ${key} --field goal` });
      return undefined;
    }
    return goalOf(answers[name], name);
  };

  const tasks = [];
  const handCheck = [];
  for (const task of live.values()) {
    const text = goal(task.key);
    if (text === undefined) continue;
    const own = itemsLine(text);
    const items = [...(own ?? [])];
    const from = [];
    let named = own !== null;
    if (task.takes && text) {
      // Only this project's keys: a goal also names versions and words such as UTF-8.
      const prefix = task.key.slice(0, task.key.lastIndexOf("-"));
      const keys = new Set(text.match(new RegExp(`\\b${prefix}-\\d+\\b`, "g")) ?? []);
      keys.delete(task.key);
      for (const key of keys) {
        const source = goal(key);
        const sourceItems = source ? itemsLine(source) : null;
        if (sourceItems === null) continue;
        named = true;
        from.push(key);
        items.push(...sourceItems);
      }
    }
    if (!named) handCheck.push({ key: task.key, title: task.title });
    tasks.push({ key: task.key, title: task.title, items: [...new Set(items)].sort((a, b) => a - b), from });
  }
  const items = [...new Set(tasks.flatMap((task) => task.items))].sort((a, b) => a - b);
  return { items, tasks, handCheck, reads };
}

/** Every saved task record answer in `dir`, decoded, by file name. */
export function readTaskAnswers(dir) {
  const answers = {};
  for (const name of readdirSync(dir).sort()) {
    if (ANSWER_FILE.test(name)) answers[name] = parseTaskAnswer(readFileSync(join(dir, name), "utf8"), name);
  }
  return answers;
}
