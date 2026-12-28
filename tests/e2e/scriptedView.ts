import { decode, encode } from "@toon-format/toon";
import { backgroundJobReceipt } from "../../src/core/pi/bashWords";
import { asAppCalls, messageText, type ProviderToolCall } from "./providerRequest";

/**
 * A request as a stand-in model's script reads it: each app call the script
 * made comes back under its tool's own name with the answer its tool gave.
 *
 * A script writes `emit_card` and its arguments; the stand-in sends the
 * command's line (`appCommandLine`) and the command prints its answer shaped
 * for a shell (`src/core/axi/appToolAnswers.ts`). This turns both back, so a
 * journey's script reads facts, never a shape the app is free to change. A line
 * a script writes itself, flags and all, keeps the answer its command printed,
 * a slow one's included.
 * The lines the stand-in ran for a slow command (`slowCommandLine`) are left
 * out, and the call they were for carries the answer they brought. Calls the
 * script made at once and the stand-in sent one by one read as made at once.
 */
export function asScripted(body: string): string {
  const request = requestOf(body);
  if (!request) return body;
  const slow = slowCommands(request);
  const items = inBatches(withoutCalls(itemsOf(request), slow.followUps));
  const made = new Map<string, string>();
  const read = (id: string | undefined, name: string, args: Record<string, unknown>) => {
    const call = scriptedCall({ name, args });
    if (call && id) made.set(id, call.name);
    return call;
  };
  const answered = (id: string | undefined, content: unknown) => {
    if (id === undefined) return undefined;
    const tool = made.get(id);
    const brought = slow.answers.get(id);
    return tool === undefined ? brought : answerAsGiven(tool, brought ?? messageText(content));
  };
  for (const item of items) {
    if (item.type === "function_call") {
      const call = read(item.call_id, item.name ?? "", JSON.parse(item.arguments || "{}"));
      if (call) Object.assign(item, { name: call.name, arguments: JSON.stringify(call.args) });
    }
    if (item.type === "function_call_output")
      item.output = answered(item.call_id, item.output) ?? item.output;
    if (item.role === "tool")
      item.content = answered(item.tool_call_id, item.content) ?? item.content;
    for (const { id, function: fn } of item.tool_calls ?? []) {
      const call = read(id, fn.name, JSON.parse(fn.arguments || "{}"));
      if (call) Object.assign(fn, { name: call.name, arguments: JSON.stringify(call.args) });
    }
    for (const part of partsOf(item)) {
      if (part.type === "tool_use") {
        const call = read(part.id, part.name ?? "", part.input ?? {});
        if (call) Object.assign(part, { name: call.name, input: call.args });
      }
      if (part.type === "tool_result")
        part.content = answered(part.tool_use_id, part.content) ?? part.content;
    }
  }
  if (made.size === 0 && slow.followUps.size === 0) return body;
  return JSON.stringify({ ...request, [request.messages ? "messages" : "input"]: items });
}

/**
 * The line a model runs next when an app command it ran is not finished with:
 * the command alone, to read an answer kept past the shell's time limit, or the
 * same line again, for one that was not run because an earlier answer was
 * waiting (`renderAppToolReply`). The stand-in runs it before it asks a script,
 * so no script answers a command that has not answered yet. A journey's browser
 * and share scripts read their own slow commands (`browserScript.ts`,
 * `shareItem.ts`), a share's with `status`: that line is the read, not a call
 * to run again.
 */
export function slowCommandLine(body: string): string | undefined {
  const request = requestOf(body);
  return request && slowCommands(request).next;
}

/** The newest call a script made that has its result: the one a batch sent one by one goes on from. */
export function newestAnsweredCall(body: string): string | undefined {
  const request = requestOf(body);
  if (!request) return undefined;
  const { followUps } = slowCommands(request);
  return itemsOf(request)
    .flatMap(eventsOf)
    .findLast((event) => "result" in event && !followUps.has(event.id))?.id;
}

/**
 * A scripted call's id: the stand-in that made it, the request its script
 * answered, then its place in that answer. A journey that opens the app again
 * starts another stand-in, which counts its requests from one over the same
 * conversation, so the count alone would name two batches alike.
 */
export const scriptedCallId = (
  kind: "call" | "toolu",
  standIn: string,
  request: number,
  index: number,
) => `${kind}_${standIn}-${request}_${index + 1}`;
const batchOf = (id: string | undefined) =>
  /^(?:call|toolu)_((?:[0-9a-f]{8}-)?\d+)_\d+$/.exec(id ?? "")?.[1];

type WireRequest = { messages?: WireItem[]; input?: WireItem[] | string };

function requestOf(body: string): WireRequest | undefined {
  return body.trimStart().startsWith("{") ? (JSON.parse(body) as WireRequest) : undefined;
}

const itemsOf = (request: WireRequest): WireItem[] =>
  request.messages ?? (Array.isArray(request.input) ? request.input : []);

const partsOf = (item: WireItem): WirePart[] =>
  Array.isArray(item.content) ? (item.content as WirePart[]) : [];

/** Each call a request holds with its command line, and each result, in the request's order. */
type WireEvent = { id: string } & ({ line: string } | { result: string });

function eventsOf(item: WireItem): WireEvent[] {
  const line = (args: unknown) => String((args as { command?: unknown } | null)?.command ?? "");
  if (item.type === "function_call")
    return [{ id: item.call_id ?? "", line: line(JSON.parse(item.arguments || "{}")) }];
  if (item.type === "function_call_output")
    return [{ id: item.call_id ?? "", result: messageText(item.output) }];
  if (item.role === "tool")
    return [{ id: item.tool_call_id ?? "", result: messageText(item.content) }];
  return [
    ...(item.tool_calls ?? []).map((call) => ({
      id: call.id ?? "",
      line: line(JSON.parse(call.function.arguments || "{}")),
    })),
    ...partsOf(item).flatMap((part): WireEvent[] => {
      if (part.type === "tool_use") return [{ id: part.id ?? "", line: line(part.input) }];
      if (part.type === "tool_result")
        return [{ id: part.tool_use_id ?? "", result: messageText(part.content) }];
      return [];
    }),
  ];
}

/** One app command and its arguments; undefined for any other line, the browser's and a share's included. */
const appCommandOf = (line: string) =>
  /^(infinitary-(?!browser-|share-)[a-z]+-axi)(?=\s|$)/.exec(line)?.[1];

/** What a kept answer opens with: the command's own header where it was run alone, then which command it answers. */
const EARLIER = /^(?:bin: .*\ndescription: .*\n)?earlier: .*\n/m;
/** The same words before a refusal, whose text follows them on its one line. */
const EARLIER_REFUSED =
  /^(error: "?)Your earlier [^:]* finished, so this [^:]* was not run[^:]*: /m;

/** What Pi's shell answers for a command it moved to the background: a receipt, never that command's answer. */
const [BACKGROUNDED = ""] = backgroundJobReceipt("\0").split("\0");

function slowCommands(request: WireRequest): {
  /** Each slow call's own answer, by its id. */
  answers: Map<string, string>;
  /** The calls the stand-in made for a slow one. */
  followUps: Set<string>;
  next: string | undefined;
} {
  const answers = new Map<string, string>();
  const followUps = new Set<string>();
  /** Each app command's call: its line, and the call it was run for, itself unless the stand-in ran it. */
  const calls = new Map<string, { command: string; line: string; for: string | undefined }>();
  /**
   * The call whose answer the app keeps, by command; no call where the app
   * said so only by refusing a later one, the shell having moved the kept one
   * to the background before the app could answer it.
   */
  const kept = new Map<string, string | undefined>();
  /** The calls that did not run, oldest first. */
  let unrun: { call: string; line: string }[] = [];
  for (const event of itemsOf(request).flatMap(eventsOf)) {
    if ("line" in event) {
      const { id, line } = event;
      const command = appCommandOf(line);
      if (!command) continue;
      const look = line === command && kept.has(command);
      const again = unrun.find((left) => left.line === line)?.call;
      if (look || again) followUps.add(id);
      calls.set(id, { command, line, for: look ? undefined : (again ?? id) });
      continue;
    }
    const made = calls.get(event.id);
    if (!made) continue;
    const { command, line, for: call } = made;
    const printed = event.result.replace(/^(?:exit|Exit code) \d+\n/, "");
    const earlier = EARLIER.test(printed)
      ? printed.replace(EARLIER, "")
      : EARLIER_REFUSED.test(printed)
        ? printed.replace(EARLIER_REFUSED, "$1")
        : undefined;
    const notRun = earlier !== undefined || /^code: BUSY$/m.test(printed);
    if (earlier !== undefined) {
      const waiting = kept.get(command);
      if (waiting !== undefined) answers.set(waiting, earlier);
      kept.delete(command);
    }
    if (notRun) {
      if (earlier === undefined && !kept.has(command)) kept.set(command, undefined);
      if (call && !unrun.some((left) => left.call === call)) unrun.push({ call, line });
      continue;
    }
    const running = /^running: /m.test(printed);
    if (call === undefined) {
      if (printed.startsWith(BACKGROUNDED)) continue;
      // A restart ends the work, so nothing is kept to read any more.
      if (!running) kept.delete(command);
      continue;
    }
    unrun = unrun.filter((left) => left.call !== call);
    if (running) kept.set(command, call);
    else if (call !== event.id) answers.set(call, printed);
  }
  return { answers, followUps, next: kept.keys().next().value ?? unrun[0]?.line };
}

/**
 * The items with each script's calls back in the one message it made them in,
 * and their results together after it, as a client that ran them at once sends
 * them: a steer that came between two of them reads after them all.
 */
function inBatches(items: WireItem[]): WireItem[] {
  const out: WireItem[] = [];
  /** Where a batch's calls stand, and its last result. */
  const calls = new Map<string, WireItem>();
  const results = new Map<string, WireItem>();
  const after = (item: WireItem | undefined, added: WireItem) =>
    out.splice(item ? out.indexOf(item) + 1 : out.length, 0, added);
  for (const item of items) {
    const parts = partsOf(item);
    const answered = parts.filter((part) => part.type === "tool_result");
    const uses = parts.filter((part) => part.type === "tool_use");
    const made =
      item.type === "function_call" ? item.call_id : (item.tool_calls?.[0]?.id ?? uses[0]?.id);
    const result =
      item.type === "function_call_output"
        ? item.call_id
        : (item.tool_call_id ?? answered[0]?.tool_use_id);
    const batch = batchOf(made ?? result);
    if (batch === undefined) {
      out.push(item);
      continue;
    }
    const earlier = (made ? calls : results).get(batch);
    if (made && earlier?.tool_calls) earlier.tool_calls.push(...(item.tool_calls ?? []));
    else if (earlier && uses.length + answered.length > 0) {
      const rest = parts.filter((part) => !answered.includes(part));
      (earlier.content as WirePart[]).push(...(made ? parts : answered));
      if (!made && rest.length > 0) out.push({ ...item, content: rest });
    } else {
      after(earlier, item);
      (made ? calls : results).set(batch, item);
    }
  }
  return out;
}

/** The items without these calls and their results; what else a dropped result's message held stays. */
function withoutCalls(items: WireItem[], ids: ReadonlySet<string>): WireItem[] {
  if (ids.size === 0) return items;
  const left = (item: WireItem): WireItem | undefined => {
    if (ids.has(item.call_id ?? "") || ids.has(item.tool_call_id ?? "")) return undefined;
    if (item.tool_calls) {
      const tool_calls = item.tool_calls.filter((call) => !ids.has(call.id ?? ""));
      return tool_calls.length > 0 || messageText(item.content)
        ? { ...item, tool_calls }
        : undefined;
    }
    const parts = partsOf(item);
    const content = parts.filter((part) => !ids.has(part.id ?? part.tool_use_id ?? ""));
    if (content.length === parts.length) return item;
    return content.length > 0 ? { ...item, content } : undefined;
  };
  return items.flatMap((item) => left(item) ?? []);
}

type WirePart = {
  type?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  content?: unknown;
};
type WireItem = {
  type?: string;
  role?: string;
  content?: unknown;
  output?: unknown;
  call_id?: string;
  name?: string;
  arguments?: string;
  tool_call_id?: string;
  tool_calls?: { id?: string; function: { name: string; arguments: string } }[];
};

/** The one app call a line written by `appCommandLine` runs; undefined for any other call. */
function scriptedCall(call: ProviderToolCall): ProviderToolCall | undefined {
  if (!/^\S+ \S+ --input '/.test(String(call.args.command ?? ""))) return undefined;
  const calls = asAppCalls(call);
  return calls.length === 1 && calls[0] !== call ? calls[0] : undefined;
}

type Answer = Record<string, unknown>;

const isAnswer = (value: unknown): value is Answer =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A list as its tool gave it: an empty one prints as a line saying so, such as `0 items`. */
const listed = (value: unknown) => (typeof value === "string" && /^0 \w/.test(value) ? [] : value);

/**
 * What a tool answered, read back from what its command printed. Text that is
 * no printed answer, such as a clipped one, stays as it came.
 */
export function answerAsGiven(tool: string, printed: string): string {
  // Pi's shell opens a result with its exit code, Claude's client only a failed one's.
  const text = printed.replace(/^(?:exit|Exit code) \d+\n/, "").trimEnd();
  let answer: unknown;
  try {
    answer = decode(text);
  } catch {
    return printed;
  }
  // Prose reads as a printed answer wherever a line of it holds a colon.
  if (!isAnswer(answer) || encode(answer) !== text) return printed;
  const { help: _help, ...given } = answer;
  if (typeof given.error === "string") return given.error;
  if (Object.keys(given).join() === "result")
    return typeof given.result === "string" ? given.result : json(given.result);
  const shape = GIVEN[tool];
  return shape ? shape(given) : json(given);
}

const json = (value: unknown) => JSON.stringify(value, null, 2);

const GIVEN: Record<string, (given: Answer) => string> = {
  integrations: (given) => JSON.stringify(given),
  github_read: ({ count, items, body, ...rest }) => {
    const whole =
      isAnswer(body) && count === 0
        ? Object.fromEntries(Object.entries(body).map(([key, value]) => [key, listed(value)]))
        : body;
    return json({ ...rest, body: items === undefined ? whole : listed(items) });
  },
  github_write: ({ watch, ...rest }) => [json(rest), ...(watch ? [watch] : [])].join("\n\n"),
  check_change: ({ notice, change, change_id, base, note, checks, ...facts }) =>
    [
      ...(notice ? [notice] : []),
      change,
      `facts: ${JSON.stringify({ ...facts, change: { id: change_id ?? null, base: base ?? null }, checks: listed(checks) })}`,
      ...(note ? [note] : []),
    ].join("\n"),
  knowledge: ({ total, hits, ...rest }) =>
    Array.isArray(hits)
      ? [`${total} matches, best first:`, ...hits.map((hit) => `- ${hit}`)].join("\n")
      : json({ total, hits, ...rest }),
  tasks: ({ shown, total, tasks, next, ...rest }) =>
    tasks === undefined
      ? json({ shown, total, next, ...rest })
      : `${shown} of ${total} matching tasks:\n${json(listed(tasks))}${next ? `\nMore: read with next "${next}" for the next page.` : ""}`,
};
