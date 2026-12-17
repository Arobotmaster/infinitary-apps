import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { openDatabase } from "../../../src/core/storage/db";
import { seedTask } from "../../../src/core/tasks/seedTask";
import { TaskService } from "../../../src/core/tasks/taskService";
import type { HomeRead } from "../browserFreshHome";

/** The two paired work computers' ids, as the test's device list names them. */
type Input = { peers: [string, string] };

/**
 * The home the issue was seen in: six crewmates on this computer and twelve
 * on each of two paired work computers, so the rightmost computer's ring
 * reaches under the right rail in a 1280 by 800 window.
 */
const CREW_ON = [6, 12, 12] as const;

const crewId = (computer: number, index: number) => `rail-crew-${computer}-${index}`;

const TITLES = [
  "Bake the lighting for the harbor level",
  "Fix the save-file crash on resume",
  "Translate the menus into Spanish",
  "Run the controller tests",
  "Compress the music tracks",
  "Profile the forest level's frame rate",
  "Rebuild the navigation meshes",
  "Write tests for the quest log",
  "Add the colorblind palette",
  "Pack the texture atlases",
  "Draw the level thumbnails",
  "Update the credits screen",
];

/** Each crewmate's task record, read when the pointer opens its summary or a press opens it. */
export const asked: HomeRead[] = CREW_ON.flatMap((crew, computer) =>
  Array.from({ length: crew }, (_, i): HomeRead => ["inf:tasks:detail", [crewId(computer, i)]]),
);

export default function seed(userDataDir: string, { peers }: Input): void {
  const db = openDatabase(userDataDir);
  try {
    const tasks = new TaskService({ db, strict: true });
    CREW_ON.forEach((crew, computer) => {
      const deviceId = computer === 0 ? undefined : peers[computer - 1];
      for (let i = 0; i < crew; i++) {
        const id = crewId(computer, i);
        // A real idle task has a workspace, or boot starts it again.
        const worktreeDir = join(userDataDir, "crew", id);
        mkdirSync(worktreeDir, { recursive: true });
        seedTask(tasks, {
          id,
          title: TITLES[i] ?? `Crew ${id}`,
          status: "idle",
          worktreeDir,
          deviceId,
          sessionFile: deviceId ? `placed-${id}.jsonl` : undefined,
          outcome: "Waiting for the captain.",
          createdAt: Date.now() + computer * TITLES.length + i,
        });
      }
    });
  } finally {
    db.close();
  }
}
