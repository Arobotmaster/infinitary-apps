import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { decode } from "@toon-format/toon";
import { describe, expect, it, vi } from "vitest";
import { firstmateTools } from "../../../tests/helpers/firstmateTools";
import {
  bashQuote,
  generateForSchema,
  mulberry32,
  pick,
  serializeAppToolCall,
} from "../../../tests/helpers/generatedCalls";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { validateToolArgs } from "../session/toolArgs";
import type { BoundTool } from "../session/tools";
import { fieldToFlag, fieldToKebab, type JsonSchema } from "./appToolCommands";
import {
  SeatCommandRefusal,
  type SeatCommandStep,
  seatCommandsNote,
  seatCommandTool,
} from "./seatCommands";
import { SEAT_COMMANDS } from "./seatRegistry";

// Intent: INF-10069's approved plan, part `firstmate-commands`: the first mate's tools become a few
// commands behind one tool, "nobody should notice", and "every call still runs the tool's own code,
// argument checks and consent". Its rules, each checked across cases on the real code:
// - every tool the first mate holds has one command, and only read_more stays a tool;
// - a call written as a command line runs the same tool with the same arguments;
// - a line with any part that is no plain, known and well-formed command runs nothing, and no
//   command reads a file.

vi.setConfig({ testTimeout: 60_000 });

type Ran = { tool: string; params: unknown };

/** The command tool over the first mate's real tools, each recording its call in place of its work. */
async function recording(refuses: (tool: string) => boolean = () => false) {
  const ran: Ran[] = [];
  const held = await firstmateTools();
  const tools = held.map(
    (tool): BoundTool => ({
      ...tool,
      run: async (params) => {
        ran.push({ tool: tool.name, params });
        if (refuses(tool.name)) throw new Error(`${tool.name} said no`);
        return { text: `${tool.name} answered` };
      },
    }),
  );
  const command = seatCommandTool(tools);
  return { held, ran, run: (line: string) => command.run({ command: line }) };
}

const VERBS = SEAT_COMMANDS.flatMap((def) =>
  def.verbs.map(({ verb, tool }) => ({ words: `${def.command} ${verb}`, tool: tool as string })),
);

describe("the first mate's commands", () => {
  it("give each tool it holds one verb, and leave only read_more a tool", async () => {
    const held = (await firstmateTools()).map((tool) => tool.name);
    const verbsOf = (name: string) => VERBS.filter(({ tool }) => tool === name).length;
    expect(held.filter((name) => verbsOf(name) !== 1)).toEqual(["read_more"]);
    expect(VERBS.filter(({ tool }) => !held.includes(tool))).toEqual([]);
    expect(new Set(VERBS.map(({ words }) => words)).size).toBe(VERBS.length);
  });

  // Intent: the captain's ask, after four rounds of rules written for commands alone, for a fix
  // "in a robust and fundamental way": what a tool is for and when to call it is written once, in
  // the tool's own description, so a first mate on commands decides from the words one on typed
  // tools reads. A line worded here a second time would be heard in one mode only. The one sentence
  // a command adds is the captain's later ruling, after a round where a first mate on commands
  // closed a finished answer's task with its note still up: that sentence goes back.
  const ADDED: Record<string, string> = {
    settle_task: " While a task's note is still on the captain's screen, leave the task open.",
  };

  it("say of each tool, in the list a first mate is served, that tool's own description whole", async () => {
    const { held, run } = await recording();
    const names = held.map((tool) => tool.name);
    const listed = seatCommandsNote(held)
      .split("\n")
      .filter((line) => line.startsWith("- "));
    expect(listed).toHaveLength(VERBS.length);
    let wordForWord = 0;
    for (const { words, tool: name } of VERBS) {
      const tool = held.find((candidate) => candidate.name === name) as BoundTool;
      const opening = `- ${name}: \`${words}\` - `;
      const line = listed.find((candidate) => candidate.startsWith(opening));
      expect(line, words).toBeDefined();
      const whole = (line as string).slice(opening.length);
      const help = decode((await run(`${words} --help --full`)).text) as { description: string };
      expect(whole, words).toBe(help.description);
      const added = ADDED[name] ?? "";
      expect(whole.endsWith(added), words).toBe(true);
      const said = whole.slice(0, whole.length - added.length);
      // Every sentence of the typed description is there, in order, whatever names it writes as commands.
      expect(said.split(". "), words).toHaveLength(tool.description.split(". ").length);
      // A description that names no tool has no name to write as a command, so it is served as typed.
      if (names.some((other) => tool.description.includes(other))) continue;
      expect(said, words).toBe(tool.description);
      wordForWord++;
    }
    expect(wordForWord).toBeGreaterThan(10);
  });

  // A typed tool's field may point at another tool's, which the first mate reads beside it; a
  // command's help is read alone.
  it("give a field's whole rule in their help, not a pointer to another command's", async () => {
    const { run } = await recording();
    const helps = new Map<string, string>();
    for (const { words } of VERBS)
      helps.set(words, (await run(`${words} --help --full`)).text.replaceAll("\\n", "\n"));
    expect(helps.get("infinitary-crew-axi spawn")).toMatch(
      /--short-title".*at most 3 words and 24/,
    );
    expect(helps.get("infinitary-crew-axi spawn")).toMatch(/^runs_on_ask: Before start, for task/m);
    expect(helps.get("infinitary-task-axi update")).toMatch(
      /--short-title".*A new title without one drops the old.*at most 3 words and 24/,
    );
    expect(helps.get("infinitary-task-axi create")).toMatch(
      /--internal-step".*True when the captain did not ask for this work/,
    );
    const pointers = [...helps].flatMap(([words, help]) =>
      help
        .split("\n")
        .filter((line) => /\bAs infinitary-/.test(line) && !line.includes("That field: "))
        .map((line) => `${words}: ${line}`),
    );
    expect(pointers).toEqual([]);
  });

  // Intent: the live evaluations of these commands, where first mates copied a steer example's
  // --response-context with a made-up message id and the host refused it; the first mate's optional
  // fields are routing facts it holds only sometimes.
  it("give examples that send only required fields wherever a verb has one", async () => {
    const { held, ran, run } = await recording();
    let checked = 0;
    for (const { words, tool: name } of VERBS) {
      const tool = held.find((candidate) => candidate.name === name) as BoundTool;
      const required = new Set((tool.parameters as { required?: string[] }).required ?? []);
      if (required.size === 0) continue;
      const help = decode((await run(`${words} --help`)).text) as { examples?: string[] };
      for (const example of help.examples ?? []) {
        ran.length = 0;
        await run(example);
        expect(
          ran.map((call) => call.tool),
          example,
        ).toEqual([name]);
        const sent = Object.keys(ran[0]?.params as Record<string, unknown>);
        expect(
          sent.filter((field) => !required.has(field)),
          example,
        ).toEqual([]);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(40);
  });

  // --input's keys by field name or as a flag spells them: a first mate that has read a verb's
  // flags writes a whole call in their spelling.
  it("run the call a line was written from, as flags, --<flag>-json, --input in either spelling and both", async () => {
    const { held, ran, run } = await recording();
    const rng = mulberry32(0x1009_9001);
    const CASES_PER_TOOL = 12;
    for (const { words, tool: name } of VERBS) {
      const tool = held.find((candidate) => candidate.name === name) as BoundTool;
      const spec = { ...tool, parameters: tool.parameters as unknown as JsonSchema };
      for (let i = 0; i < CASES_PER_TOOL; i++) {
        let call: Record<string, unknown>;
        // A call the tool's own schema refuses is refused either way.
        do call = generateForSchema(spec.parameters, rng) as Record<string, unknown>;
        while (!validateToolArgs(tool, structuredClone(call)).ok);
        const keys = Object.keys(call);
        const split = Math.floor(rng() * (keys.length + 1));
        const part = (from: number, to?: number) =>
          Object.fromEntries(keys.slice(from, to).map((key) => [key, call[key]]));
        const spelled = (key: string) =>
          pick(rng, [key, fieldToKebab(key), fieldToFlag(key).slice(2)]);
        const forms = [
          serializeAppToolCall(spec, call, rng),
          serializeAppToolCall(spec, call, rng, "json"),
          ["--input", JSON.stringify(call)],
          [
            "--input",
            JSON.stringify(Object.fromEntries(keys.map((key) => [spelled(key), call[key]]))),
          ],
          [
            "--input",
            JSON.stringify(part(0, split)),
            ...serializeAppToolCall(spec, part(split), rng),
          ],
        ];
        for (const argv of forms) {
          ran.length = 0;
          const line = [words, ...argv.map((arg) => quoted(arg, rng))].join(" ");
          await run(line);
          expect(ran, line).toEqual([{ tool: name, params: call }]);
        }
      }
    }
  });

  /** `arg` in a form the tool's description teaches, or with no quotes where it needs none. */
  function quoted(arg: string, rng: () => number): string {
    const forms = [bashQuote(arg), `"${arg.replace(/["\\$`]/g, "\\$&")}"`];
    if (/^[\w./:=-]+$/.test(arg)) forms.push(arg);
    if (!arg.split("\n").includes("EOF")) forms.push(`"$(cat <<'EOF'\n${arg}\nEOF\n)"`);
    return pick(rng, forms);
  }

  // Intent: a defect the live evaluations of these commands showed. A first mate wrote this call,
  // with three fields in their flags' spelling, and the lesson's task started without the
  // captain's words or its personal workspace mark: the argument check drops a key it does not
  // know. The call below is the one it wrote.
  const WRITTEN = {
    title: "Teach how the rook moves in chess",
    "short-title": "Chess rook lesson",
    goal: "Run a lesson teaching the captain how the rook moves in chess.",
    "user-words": "Teach me how the rook moves in chess.",
    "personal-ui": true,
    shape: { ongoing: true, intelligence: "high" },
  };

  it("read a field written in --input as its flag spells it as that field", async () => {
    const { ran, run } = await recording();
    await run(`infinitary-crew-axi spawn --input ${bashQuote(JSON.stringify(WRITTEN))}`);
    expect(ran).toEqual([
      {
        tool: "spawn_crewmate",
        params: {
          title: "Teach how the rook moves in chess",
          short_title: "Chess rook lesson",
          goal: "Run a lesson teaching the captain how the rook moves in chess.",
          user_words: "Teach me how the rook moves in chess.",
          personal_ui: true,
          shape: { ongoing: true, intelligence: "high" },
        },
      },
    ]);
  });

  it("run nothing for an --input that names no field of the verb, or one field twice", async () => {
    const { ran, run } = await recording();
    const unknown = { ...WRITTEN, "captains-words": "Teach me how the rook moves in chess." };
    await expect(
      run(`infinitary-crew-axi spawn --input ${bashQuote(JSON.stringify(unknown))}`),
    ).rejects.toThrow(
      /--input names "captains-words", which is no field of spawn\n.*\n--user-words string/s,
    );
    const twice = { ...WRITTEN, short_title: "Rook lesson" };
    await expect(
      run(`infinitary-crew-axi spawn --input ${bashQuote(JSON.stringify(twice))}`),
    ).rejects.toThrow('--input gives short_title twice, as "short-title" and "short_title"');
    expect(ran).toEqual([]);
  });
});

describe("a line", () => {
  const file = join(scratchDir("infinitary-seat-file-"), "call.json");
  writeFileSync(file, JSON.stringify({ card_id: "from-a-file" }));
  /** A command of each kind, and whether a shell would see it succeed; none is one no line may hold. */
  const KINDS: Record<string, { text: string; ran?: string; ok?: boolean }> = {
    call: { text: "infinitary-card-axi close --card-id c1", ran: "close_card", ok: true },
    refused: { text: "infinitary-crew-axi log", ran: "supervision_log", ok: false },
    help: { text: "infinitary-card-axi close --help", ok: true },
    unknownFlag: { text: "infinitary-card-axi close --card-id c1 --now" },
    missingField: { text: "infinitary-card-axi close" },
    unknownVerb: { text: "infinitary-card-axi open --card-id c1" },
    program: { text: "ls" },
    unknownField: { text: `infinitary-card-axi close --input '{"card_id":"c1","now":true}'` },
    inputFile: { text: `infinitary-card-axi close --input ${bashQuote(`@${file}`)}` },
    inputPath: { text: `infinitary-card-axi close --input ${bashQuote(file)}` },
    flagFile: { text: `infinitary-card-axi close --card-id-file ${bashQuote(file)}` },
    pipe: { text: "infinitary-card-axi close --card-id c1 | cat" },
    redirect: { text: "infinitary-card-axi close --card-id c1 > out" },
    expansion: { text: 'infinitary-card-axi close --card-id "$HOME"' },
  };

  it("of up to three commands runs as a shell would, or runs nothing when any part is not one", async () => {
    const { ran, run } = await recording((tool) => tool === "supervision_log");
    const kinds = Object.keys(KINDS);
    const lines: { kinds: string[]; joins: string[] }[] = [];
    for (const a of kinds) {
      lines.push({ kinds: [a], joins: [] });
      for (const b of kinds)
        for (const first of [";", "&&"]) {
          lines.push({ kinds: [a, b], joins: [first] });
          for (const c of kinds)
            for (const second of [";", "&&"])
              lines.push({ kinds: [a, b, c], joins: [first, second] });
        }
    }
    expect(lines).toHaveLength(14 + 2 * 14 ** 2 + 4 * 14 ** 3);
    for (const { kinds: held, joins } of lines) {
      const line = held.reduce(
        (text, kind, i) => `${text}${i ? ` ${joins[i - 1]} ` : ""}${KINDS[kind]?.text}`,
        "",
      );
      const plain = held.every((kind) => KINDS[kind]?.ok !== undefined);
      const expected: string[] = [];
      const answered: boolean[] = [];
      let ok = true;
      for (const [i, kind] of (plain ? held : []).entries()) {
        if (joins[i - 1] === "&&" && !ok) continue;
        const { ran: tool, ok: succeeds } = KINDS[kind] as (typeof KINDS)[string];
        if (tool) expected.push(tool);
        ok = succeeds === true;
        answered.push(ok);
      }
      ran.length = 0;
      const outcome = await run(line).then(
        ({ details }) =>
          ((details?.commands ?? []) as SeatCommandStep[]).map(({ refused }) => !refused),
        (error) => error as Error,
      );
      expect(
        ran.map(({ tool }) => tool),
        line,
      ).toEqual(expected);
      // With nothing done the model must read an error, as from a tool that threw.
      if (answered.some(Boolean)) expect(outcome, line).toEqual(answered);
      else expect(outcome, line).toBeInstanceOf(SeatCommandRefusal);
    }
  });
});
