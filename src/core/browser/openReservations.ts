type Opening = { engine?: "chrome"; fontconfig?: string; count: number; shareable?: boolean };

export type OpeningTasks = Map<string, Opening>;

// i18n-exempt: refusal returned to the task command
export const reopenGone = () => ({
  ok: false as const,
  text: "This task has no browser to open again.",
});
// i18n-exempt: refusal returned to the task command
export const OPENED_MEANWHILE = "This task's browser opened meanwhile; press the button again.";
// i18n-exempt: a refusal read by the crewmate
export const OPENING = "This task's browser is opening; try again once it is ready.";

export function reserveOpen(
  openingTasks: OpeningTasks,
  taskId: string,
  options: { engine?: "chrome"; fontconfig?: string },
): (() => void) | undefined {
  let current = openingTasks.get(taskId);
  if (current && (current.engine !== options.engine || current.fontconfig !== options.fontconfig))
    return undefined;
  if (!current) {
    current = { ...options, count: 0 };
    openingTasks.set(taskId, current);
  }
  current.count += 1;
  return () => {
    if (--current.count === 0) openingTasks.delete(taskId);
  };
}
