import { createHash } from "node:crypto";
import { Script } from "node:vm";
import { offeringKey, parseOfferingKey } from "@shared/modelSlots";
import type { Router } from "../routing/router";
import type { PiModelRef } from "../routing/routingEngine";
import type { TaskRecord } from "../storage/taskRecords";
import type { TaskService } from "../tasks/taskService";

/**
 * What the host checks of a program before it files one (INF-799 piece 2,
 * docs/programs.md "Filing a program"), and the digest that keys a call in
 * the journal. Nothing here reads what a script means: that it compiles
 * as the body of an async function, that it imports nothing, and that its
 * bound is a positive whole number. Beside them, the premium check a part on
 * a named model passes when it is filed and when it starts.
 */

export type ProgramAsk = { script?: unknown; args?: unknown; bound?: unknown };

/** Why a declared program cannot be filed, in words, or undefined when it can. */
export function programRefusal(program: ProgramAsk): string | undefined {
  const { script, bound } = program;
  if (typeof script !== "string" || !script.trim())
    return "program.script must be the script's JavaScript as a string.";
  if (typeof bound !== "number" || !Number.isInteger(bound) || bound < 1)
    return "program.bound must be your proposed upper bound on the script's task() calls, a whole number of at least 1.";
  // A static import does not compile in a function body; a dynamic one would at runtime.
  if (/\bimport\s*\(/.test(script))
    return "program.script imports code; a program has only task(), ask(), log(), phase() and args.";
  try {
    // Compiled, never run: a syntax error is refused before anything is filed.
    new Script(`(async () => {\n${script}\n})()`, { filename: "program.js" });
  } catch (caught) {
    return `program.script does not compile: ${caught instanceof Error ? caught.message : String(caught)}.`;
  }
  try {
    JSON.stringify(program.args ?? null);
  } catch {
    return "program.args must be JSON.";
  }
  return undefined;
}

/** JSON with every object's keys in order, so equal calls digest equally. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`)
      .join(",")}}`;
  return JSON.stringify(value ?? null);
}

/**
 * The digest that keys one call in the journal: its host function and
 * every argument it was made with. A replayed call equal to a recorded one
 * digests the same and takes that call's answer (Claude's own resume rule).
 */
export function callDigest(op: string, input: readonly unknown[]): string {
  return createHash("sha256")
    .update(canonical([op, ...input]))
    .digest("hex")
    .slice(0, 32);
}

/**
 * The model a part's script named that sits at premium while its program
 * carries no premium ask (INF-7694), or undefined. Read when the part is
 * filed and again at each start, since the captain may move the model to
 * premium meanwhile; a model the first mate later names for the part in its
 * place is the captain's own pick, so only the script's name is read. The
 * model the captain named for the task that started the program is their
 * consent for it there too (`captainModel`, INF-8592 finding 3), so a part
 * whose model is an offering that name reaches passes.
 *
 * `opens` is the offering a session is about to open on, and decides when
 * given. Without it the name alone decides, and only when every offering it
 * reaches is premium without consent: a name that also reaches another
 * offering, or that names an Off one while a live own id collides, is
 * judged again at the open, on the offering routing resolved.
 */
export function namedPremiumUnasked(
  router: Pick<Router, "namedOfferings" | "slotsOf"> | undefined,
  part: { model?: string | undefined; override_model_id?: string | undefined },
  program: Pick<TaskRecord, "shape"> | undefined,
  captainModel?: string,
  opens?: PiModelRef,
  deviceId?: string | null,
): string | undefined {
  const { model } = part;
  if (!model || !router || part.override_model_id !== model || program?.shape?.premium_ask)
    return undefined;
  const consented = new Set(captainModel ? router.namedOfferings(captainModel) : []);
  if (opens)
    return !consented.has(offeringKey(opens)) && router.slotsOf(opens, deviceId).includes("premium")
      ? model
      : undefined;
  const unasked = (key: string) =>
    !consented.has(key) && router.slotsOf(parseOfferingKey(key)).includes("premium");
  const reached = router.namedOfferings(model);
  return reached.length && reached.every(unasked) ? model : undefined;
}

/**
 * The model the captain named for the task whose crewmate started this
 * program (its `override_model_id`), read live so a later rename by the
 * first mate is the one that counts; undefined for a program the first mate
 * filed, which has no such task.
 */
export function programCaptainModel(
  tasks: Pick<TaskService, "crewFilingOrigin">,
  program: Pick<TaskRecord, "id"> | undefined,
): string | undefined {
  return program
    ? tasks.crewFilingOrigin(program.id)?.shape?.override_model_id?.trim() || undefined
    : undefined;
}
