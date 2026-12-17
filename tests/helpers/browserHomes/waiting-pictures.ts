import { join } from "node:path";
import { CardStore } from "../../../src/core/storage/cardStore";
import { openDatabase } from "../../../src/core/storage/db";
import { seedTask } from "../../../src/core/tasks/seedTask";
import { TaskService } from "../../../src/core/tasks/taskService";
import { seedCrewTranscript } from "../../e2e/transcriptFixtures";
import {
  WAITING_PICTURES_CARD as CARD_ID,
  WAITING_PICTURES_TASK as TASK_ID,
  WAITING_PICTURES_CARD_TITLE as TITLE,
} from "../../fixtures/waitingPictures";
import type { HomeRead } from "../browserFreshHome";

const SESSION = "7c1e9a40-2b5d-4f8e-a6c3-1d9b0e4f7a28";

/** The card's thread and the task's record and transcript, read when each shows. */
export const asked: HomeRead[] = [
  ["inf:cards:thread", [CARD_ID]],
  ["inf:tasks:detail", [TASK_ID]],
  ["inf:tasks:crewmate", [TASK_ID]],
  ["inf:tasks:crewmate:live", [TASK_ID]],
];

/**
 * The first mate's decision on which screenshot a guide uses, answered in its reply row, and one
 * idle task whose crewmate has a session, so its Crewmate tab takes a line: the two other boxes a
 * picture waits in before it is sent.
 */
export default function seed(userDataDir: string): void {
  const db = openDatabase(userDataDir);
  try {
    new CardStore(db).upsert({
      id: CARD_ID,
      author: "firstmate",
      meta: "firstmate",
      priority: 30,
      title: TITLE,
      body: "<p>The guide's Settings page needs one screenshot. Send the one you want, or pick the default.</p>",
      status: "ready",
      createdAt: Date.now(),
      actions: [
        { id: "dark", label: "Use the dark one", default: true },
        { id: "later", label: "Decide later" },
      ],
    });
    seedTask(new TaskService({ db, strict: true }), {
      id: TASK_ID,
      title: "Rewrite the Settings guide",
      status: "idle",
      worktreeDir: join(userDataDir, "crew", TASK_ID),
      sessionFile: `${SESSION}.jsonl`,
    });
  } finally {
    db.close();
  }
  const at = (minutes: number) => new Date(Date.UTC(2026, 11, 15, 17, minutes)).toISOString();
  seedCrewTranscript(userDataDir, TASK_ID, `${SESSION}.jsonl`, [
    {
      type: "user",
      sessionId: SESSION,
      isSidechain: false,
      uuid: "u0",
      timestamp: at(1),
      message: {
        role: "user",
        content: "Goal: rewrite the Settings guide with fresh screenshots.",
      },
    },
    {
      type: "assistant",
      sessionId: SESSION,
      isSidechain: false,
      uuid: "u1",
      timestamp: at(2),
      message: {
        id: "m1",
        role: "assistant",
        content: [{ type: "text", text: "Send me the screenshots you want in the guide." }],
      },
    },
  ]);
}
