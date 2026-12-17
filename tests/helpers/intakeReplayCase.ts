import type { IntakeCase } from "../../scripts/evals/intakeHost";
import { ALL_REPLAY_CASES } from "../../scripts/evals/intakeReplayScore";

export function caseById(id: string): IntakeCase {
  const found = ALL_REPLAY_CASES.find((c) => c.id === id);
  if (!found) throw new Error(`missing case ${id}`);
  return found;
}
