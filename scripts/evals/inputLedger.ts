import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { type CaseInput, efficiencyVerdict } from "./armVerdicts.ts";
import type { ShellCall } from "./commandShell.ts";
import { LIST_PRICES, listCost } from "./listPrices.ts";

/**
 * The input ledger of the tools-or-commands comparison (docs/account-evaluation.md, "Where each
 * arm's input goes"): read from each trial's recorded report, with no model call, it says per arm
 * and per case where the input went, for the efficiency rule (`efficiencyVerdict`) to judge, and
 * beside it, judging nothing, what the output was written for and what the trial costs at list prices.
 */

export type Arm = "tools" | "commands";

type Usage = { input: number; output: number; cacheRead: number; cacheWrite: number };

/** The parts of a case report (scripts/evals/runner.ts) the ledger reads. */
export type TrialReport = {
  id: string;
  requestedModel?: string;
  usageTotals: Usage;
  native: { request: number; role: string; usage?: Usage | null }[];
  results?: { text?: string; servedText?: string; result?: string; shell?: ShellCall }[];
};

/** One trial's figures, each summed over the trial. */
export type TrialLedger = {
  /** Fresh input, cache reads and cache writes: what every request read. */
  input: number;
  fresh: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  requests: number;
  /** The context the trial's first request read: its prompt, tools and first message. */
  firstRequest: number;
  helpReads: number;
  /** Characters of help the model was served. */
  helpChars: number;
  /** Requests whose every call read help, and the input those requests read. */
  helpOnlyRequests: number;
  helpOnlyInput: number;
  /**
   * Requests whose every call was a refused or malformed line or a help read, at least one of them
   * a failed line, and their input: requests that ran no tool.
   */
  failedLineRequests: number;
  failedLineInput: number;
  /**
   * The output of the help-only requests, of the failed ones and of every other, the final answer
   * included. A failed request here made any call that failed, a line the shell refused, a malformed
   * command or a call the app refused, since its words are often written again.
   */
  helpOnlyOutput: number;
  failedOutput: number;
  otherOutput: number;
  /** The trial's tokens at its model's list price, in dollars; undefined for a model with none. */
  cost: number | undefined;
  /** The report's answers do not line up with its tool results, so its calls were not read. */
  callsUnread: boolean;
};

/** Characters as a reader counts them, not UTF-16 units. */
const chars = (text: string) => {
  let count = 0;
  for (const _ of text) count++;
  return count;
};

const inputOf = (usage: Usage) => usage.input + usage.cacheRead + usage.cacheWrite;

/** Whether a call's answer was a failure: the app's refusal, or a shell line that could not run whole. */
function failed({ result, shell }: NonNullable<TrialReport["results"]>[number]): boolean {
  if (result !== undefined && result !== "success") return true;
  if (!shell) return false;
  // A missing program on a line whose app calls ran (exit 127) made no call fail.
  const refused = (step: ShellCall) => step.kind === "refused-line" && step.exitCode !== 127;
  return [shell, ...(shell.steps ?? [])].some((step) => step.kind === "malformed" || refused(step));
}

/** One trial's ledger from its report. */
export function trialLedger(report: TrialReport): TrialLedger {
  const totals = report.usageTotals;
  const requests = report.native.filter((row) => row.role === "assistant");
  const price = report.requestedModel === undefined ? undefined : LIST_PRICES[report.requestedModel];
  const contextOf = new Map<number, number>();
  for (const row of requests) if (row.usage) contextOf.set(row.request, inputOf(row.usage));
  const first = [...contextOf.keys()].sort((a, b) => a - b)[0];
  const ledger: TrialLedger = {
    input: inputOf(totals),
    fresh: totals.input,
    cacheRead: totals.cacheRead,
    cacheWrite: totals.cacheWrite,
    output: totals.output,
    requests: requests.length,
    firstRequest: first === undefined ? 0 : contextOf.get(first)!,
    helpReads: 0,
    helpChars: 0,
    helpOnlyRequests: 0,
    helpOnlyInput: 0,
    failedLineRequests: 0,
    failedLineInput: 0,
    helpOnlyOutput: 0,
    failedOutput: 0,
    otherOutput: 0,
    cost: price && listCost(totals, price),
    callsUnread: false,
  };
  // Each tool result row is the answer to the request that made its call; the report's results are
  // those answers in the same order.
  const answers = report.native.filter((row) => !["assistant", "system", "user"].includes(row.role));
  const results = report.results ?? [];
  if (answers.length !== results.length) return { ...ledger, callsUnread: true };
  const kindsOf = new Map<number, (ShellCall["kind"] | "tool")[]>();
  const failedRequests = new Set<number>();
  for (const [i, result] of results.entries()) {
    const kind = result.shell?.kind ?? "tool";
    const request = answers[i]!.request;
    kindsOf.set(request, [...(kindsOf.get(request) ?? []), kind]);
    if (failed(result)) failedRequests.add(request);
    if (kind === "help") {
      ledger.helpReads++;
      ledger.helpChars += chars(result.servedText ?? result.text ?? "");
    }
  }
  for (const [request, kinds] of kindsOf) {
    const context = contextOf.get(request) ?? 0;
    if (kinds.every((kind) => kind === "help")) {
      ledger.helpOnlyRequests++;
      ledger.helpOnlyInput += context;
    } else if (kinds.every((kind) => kind === "help" || kind === "malformed" || kind === "refused-line")) {
      ledger.failedLineRequests++;
      ledger.failedLineInput += context;
    }
  }
  for (const row of requests) {
    const kinds = kindsOf.get(row.request) ?? [];
    const figure = failedRequests.has(row.request)
      ? "failedOutput"
      : kinds.length > 0 && kinds.every((kind) => kind === "help")
        ? "helpOnlyOutput"
        : "otherOutput";
    ledger[figure] += row.usage?.output ?? 0;
  }
  return ledger;
}

/** A case's trials in one arm. */
export type CaseTrials = { module: string; id: string; tools: TrialLedger[]; commands: TrialLedger[] };

/**
 * Every trial in a round's run folder: its `<module>-<arm>[-<run>]` folders, each holding a report
 * per case. `runs` keeps only those run numbers, a folder with no number being run 0. Cases come in
 * the order their first report is found, folders and files read in name order.
 */
export function readRound(folder: string, runs?: ReadonlySet<string>): CaseTrials[] {
  const cases = new Map<string, CaseTrials>();
  for (const name of readdirSync(folder).sort()) {
    const dir = join(folder, name);
    if (!statSync(dir).isDirectory()) continue;
    const match = /^(.+)-(tools|commands)(?:-(\d+))?$/.exec(name);
    if (!match) continue;
    const [, module, arm, run = "0"] = match as unknown as [string, string, Arm, string | undefined];
    if (runs && !runs.has(run)) continue;
    for (const file of readdirSync(dir).sort()) {
      // An attempt the provider failed, which the runner kept beside the trial it ran again as.
      if (!file.endsWith(".json") || /\.provider-failure-\d+\.json$/.test(file)) continue;
      let report: TrialReport;
      try {
        report = JSON.parse(readFileSync(join(dir, file), "utf8")) as TrialReport;
      } catch {
        continue;
      }
      if (!report || typeof report !== "object" || !report.native || !report.usageTotals) continue;
      const key = `${module}/${report.id}`;
      const entry = cases.get(key) ?? { module, id: report.id, tools: [], commands: [] };
      cases.set(key, entry);
      entry[arm].push(trialLedger(report));
    }
  }
  return [...cases.values()];
}

/** The figures a ledger row shows: each trial figure's mean per trial. */
export const LEDGER_FIGURES = [
  "input",
  "fresh",
  "cacheRead",
  "cacheWrite",
  "requests",
  "firstRequest",
  "helpReads",
  "helpChars",
  "helpOnlyRequests",
  "helpOnlyInput",
  "failedLineRequests",
  "failedLineInput",
  "output",
  "helpOnlyOutput",
  "failedOutput",
  "otherOutput",
] as const satisfies readonly (keyof TrialLedger)[];

/** The figures only a trial whose calls were read has, so each is a mean over those trials. */
const READ_FIGURES: ReadonlySet<string> = new Set(["helpOnlyOutput", "failedOutput", "otherOutput"]);

export type LedgerRow = {
  trials: number;
  callsUnread: number;
  /** Undefined when any trial's model has no list price, or no trial ran. */
  cost: number | undefined;
} & Record<(typeof LEDGER_FIGURES)[number], number>;

const meanCost = (trials: readonly TrialLedger[]): number | undefined => {
  const costs = trials.flatMap((t) => (t.cost === undefined ? [] : [t.cost]));
  return costs.length && costs.length === trials.length
    ? costs.reduce((sum, cost) => sum + cost, 0) / costs.length
    : undefined;
};

/** The mean per trial of each figure over `trials`. */
export function ledgerRow(trials: readonly TrialLedger[]): LedgerRow {
  const read = trials.filter((t) => !t.callsUnread);
  const row = {
    trials: trials.length,
    callsUnread: trials.length - read.length,
    cost: meanCost(trials),
  } as LedgerRow;
  for (const figure of LEDGER_FIGURES) {
    const over = READ_FIGURES.has(figure) ? read : trials;
    row[figure] = over.length ? over.reduce((sum, t) => sum + t[figure], 0) / over.length : 0;
  }
  return row;
}

/** Each case's input per trial in each arm, as the efficiency rule reads them. */
export function caseInputs(cases: readonly CaseTrials[]): CaseInput[] {
  return cases.map((c) => ({
    id: `${c.module}/${c.id}`,
    tools: c.tools.map((t) => t.input),
    commands: c.commands.map((t) => t.input),
  }));
}

/** What commands cost against tools at list prices: a reading, which no rule judges. */
export type CostReading = {
  cases: number;
  unpaired: string[];
  /** The mean over cases of each arm's mean cost per trial, in dollars. */
  costPerTrial: Record<Arm, number>;
  /** The mean per-case difference, commands minus tools, and its 95% interval. */
  difference: number;
  interval: [number, number];
  percent: number;
};

/**
 * Commands' list-price cost per trial against tools', paired by case and resampled as the efficiency
 * rule reads input. Undefined when a trial's model has no list price, or fewer than two cases ran in
 * both arms.
 */
export function costReading(cases: readonly CaseTrials[]): CostReading | undefined {
  if (cases.some((c) => [...c.tools, ...c.commands].some((t) => t.cost === undefined))) return undefined;
  const { verdict: _verdict, reasons: _reasons, inputPerTrial: costPerTrial, ...reading } = efficiencyVerdict(
    cases.map((c) => ({
      id: `${c.module}/${c.id}`,
      tools: c.tools.map((t) => t.cost!),
      commands: c.commands.map((t) => t.cost!),
    })),
  );
  return reading.cases < 2 ? undefined : { ...reading, costPerTrial };
}
