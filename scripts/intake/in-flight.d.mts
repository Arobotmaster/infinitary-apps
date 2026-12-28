export type TaskAnswer = Record<string, unknown>;
export type InFlight = {
  items: number[];
  tasks: { key: string; title: string; items: number[] }[];
  news: { number: number; at: string }[];
  waiting: number[];
  unnamed: string[];
  /** The accepted items asked about that no live task holds or names. */
  unheld: number[];
  reads: { file: string; command: string }[];
};
export function parseTaskAnswer(text: string, file?: string): TaskAnswer;
export type TaskRow = { key: string; status: string; title: string; waiting?: string };
export function waitingRows(answers: Record<string, TaskAnswer | unknown[]>, file: string): { rows: TaskRow[]; read?: { file: string; command: string } };
export function inFlightFrom(answers: Record<string, TaskAnswer>, options?: { newsSince?: string | null; waitingTasks?: boolean; accepted?: number[] | null }): InFlight;
export function readTaskAnswers(dir: string): Record<string, TaskAnswer>;
