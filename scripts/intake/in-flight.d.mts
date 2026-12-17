export const IN_FLIGHT_TITLES: readonly { title: string; file: string; takes: boolean }[];
export type TaskAnswer = Record<string, unknown>;
export type InFlight = {
  items: number[];
  tasks: { key: string; title: string; items: number[]; from: string[] }[];
  handCheck: { key: string; title: string }[];
  reads: { file: string; command: string }[];
};
export function parseTaskAnswer(text: string, file?: string): TaskAnswer;
export function itemsLine(goal: string | null | undefined): number[] | null;
export function inFlightFrom(answers: Record<string, TaskAnswer>): InFlight;
export function readTaskAnswers(dir: string): Record<string, TaskAnswer>;
