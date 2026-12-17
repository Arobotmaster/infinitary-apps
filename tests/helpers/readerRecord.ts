import { renderFollowupBrief } from "@core/orchestrator/intentBrief";
import {
  READER_DATA_LABEL,
  readerDataAnswer,
  readerDataLine,
  readerReport,
} from "@core/orchestrator/readerData";
import { seedTask } from "@core/tasks/seedTask";
import type { TaskService } from "@core/tasks/taskService";
import { fencedListReminder } from "@shared/outsideData";

/** What the unsafe data reader wrote, before the record marks it. */
export const READER_WORDS = {
  progress: "Read issue 12 and its three comments; the reporter attached a log.",
  report:
    "The reporter says the export button stays grey after every sync.\nTheir log shows the export request timing out after 30 seconds.",
  followup: {
    title: "Fix the export button after a sync",
    goal: "The export button turns active again once a sync finishes.",
    why: "Issue 12's reporter shows the button staying grey after every sync, and their log names a timeout in the export request.",
  },
} as const;

/**
 * An unsafe data reader's record as the host keeps it: its progress note,
 * report and follow-up written between reader-data marks with their
 * reminders by the same helpers the report intake uses
 * (`reportIntake.noteProgress`, `crewToolHooks`' report, `fileFollowup`).
 */
export function seedReaderRecord(tasks: TaskService, at = Date.now()) {
  const reader = seedTask(tasks, {
    id: "reader-record",
    title: "Read issue 12 on the export button",
    status: "idle",
    shape: { kind: "research", deliverable: "answer", unsafe_data_reader: true },
  });
  tasks.noteProgress(reader.id, readerDataLine(READER_WORDS.progress, at));
  const [text, summary] = readerReport(READER_WORDS.report, undefined, at);
  tasks.turns.recordReport(reader.id, { text, ...(summary ? { summary } : {}) });
  const goal = readerDataLine(READER_WORDS.followup.goal, at);
  const why = readerDataAnswer(READER_WORDS.followup.why, at);
  const { record: followup } = tasks.fileFollowup({
    id: "reader-followup",
    originId: reader.id,
    title: READER_WORDS.followup.title,
    goal,
    why,
    prompt: renderFollowupBrief(
      {
        goal,
        why: `${why}\n${fencedListReminder(READER_DATA_LABEL)}`,
        filedBy: "crewmate 1",
        originTitle: reader.title,
        originKey: reader.key,
      },
      undefined,
    ),
  });
  return { reader: tasks.get(reader.id) ?? reader, followup };
}
