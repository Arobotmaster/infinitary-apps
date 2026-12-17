import type { AppDatabase } from "./db";
import { prepared } from "./statements";
import { EVERY_STATUS, MISSING_INVARIANTS } from "./taskInvariants";
import type { Row } from "./taskRecordRows";
import type { PartCounts, TaskStatus, TreeCounts } from "./taskRecordTypes";

/**
 * How many children each of these parents has, how many of them closed,
 * and the closed ones' ids in the order they closed, oldest first.
 */
export function childCounts(
  db: AppDatabase,
  parentIds: readonly string[],
): Map<string, PartCounts> {
  const counts = new Map<string, PartCounts>();
  if (parentIds.length === 0) return counts;
  const rows = prepared(
    db,
    `SELECT parent_id, COUNT(*) AS total,
            SUM(status NOT IN ('open', 'active')) AS closed,
            json_group_array(id ORDER BY closed_at, created_at, id)
              FILTER (WHERE status NOT IN ('open', 'active')) AS closed_ids
     FROM tasks WHERE parent_id IN (SELECT value FROM json_each(?))
     GROUP BY parent_id`,
  ).all(JSON.stringify(parentIds)) as {
    parent_id: string;
    total: number;
    closed: number;
    closed_ids: string;
  }[];
  for (const row of rows) {
    const closedIds = JSON.parse(row.closed_ids) as string[];
    counts.set(row.parent_id, { total: row.total, closed: row.closed, closedIds });
  }
  return counts;
}

/**
 * Every task under each of these parents at any depth, counted as
 * `childCounts` counts its parts, for a parent one of whose parts has
 * parts of its own; a parent whose tree is its parts alone is left out.
 * The walk stops 64 levels down, the hierarchy cap `shownOf` keeps too, so
 * a loop of parents the graph refused to write cannot run without end.
 */
export function treeCounts(db: AppDatabase, parentIds: readonly string[]): Map<string, TreeCounts> {
  const counts = new Map<string, TreeCounts>();
  if (parentIds.length === 0) return counts;
  const rows = prepared(
    db,
    // i18n-exempt: SQL, never shown to a person
    `WITH RECURSIVE under(root, id, status, closed_at, created_at, depth) AS (
       SELECT parent_id, id, status, closed_at, created_at, 1
       FROM tasks WHERE parent_id IN (SELECT value FROM json_each(?))
       UNION ALL
       SELECT under.root, t.id, t.status, t.closed_at, t.created_at, under.depth + 1
       FROM tasks t JOIN under ON t.parent_id = under.id
       WHERE under.depth < 64
     )
     SELECT root, COUNT(*) AS total,
            SUM(status NOT IN ('open', 'active')) AS closed,
            json_group_array(id ORDER BY closed_at, created_at, id)
              FILTER (WHERE status NOT IN ('open', 'active')) AS closed_ids
     FROM under GROUP BY root HAVING MAX(depth) > 1`,
  ).all(JSON.stringify(parentIds)) as {
    root: string;
    total: number;
    closed: number;
    closed_ids: string;
  }[];
  for (const row of rows) {
    const closedIds = JSON.parse(row.closed_ids) as string[];
    counts.set(row.root, { total: row.total, closed: row.closed, closedIds });
  }
  return counts;
}

/**
 * How many parts a program filed and how many of them are open or active,
 * without composing them: the program pump runs on every task write while
 * its calls wait, so it seeks two counts rather than every part's record.
 */
export function programPartCounts(
  db: AppDatabase,
  shapesExist: boolean,
  programId: string,
): { parts: number; open: number } {
  // i18n-exempt: SQL, never shown to a person
  const sql = shapesExist
    ? `SELECT COUNT(*) AS parts, COALESCE(SUM(t.status IN ('open', 'active')), 0) AS open
       FROM tasks t JOIN task_programs p ON p.task_id = t.id
       WHERE t.parent_id = ? AND json_extract(p.value_json, '$.program_part') IS NOT NULL`
    : `SELECT COUNT(*) AS parts, COALESCE(SUM(status IN ('open', 'active')), 0) AS open
       FROM tasks WHERE parent_id = ? AND json_extract(shape_json, '$.program_part') IS NOT NULL`;
  const row = prepared(db, sql).get(programId) as { parts: number; open: number };
  return { parts: row.parts, open: row.open };
}

/** Earliest child creation or start after a request, without composing child records. */
export function firstChildActivityAfter(
  db: AppDatabase,
  table: string,
  parentId: string,
  since: number,
): number | undefined {
  const row = prepared(
    db,
    `SELECT MIN(at) AS at FROM (
      SELECT created_at AS at FROM ${table} WHERE parent_id = ? AND created_at > ?
      UNION ALL
      SELECT started_at AS at FROM ${table} WHERE parent_id = ? AND started_at > ?
    )`,
  ).get(parentId, since, parentId, since) as { at: number | null };
  return row.at ?? undefined;
}

/**
 * Tasks closed with a container close's reason (finished or cancelled) that
 * have a live child, for the container repair (INF-3846): it seeks the
 * live rows by status, so it grows with open work, never with the closed
 * history, and leaves out merged and answered parents.
 */
export function closedParentsWithLiveChildren(db: AppDatabase): string[] {
  const rows = prepared(
    db,
    `SELECT DISTINCT parent.id AS id FROM tasks AS child
     JOIN tasks AS parent ON parent.id = child.parent_id
     WHERE child.status IN ('open', 'active') AND parent.status IN ('done', 'dropped')
       AND parent.closed_reason IN ('finished', 'cancelled')
     ORDER BY parent.id`,
  ).all() as { id: string }[];
  return rows.map((row) => row.id);
}

/**
 * The earliest start among a parent's merged or finished building parts -
 * work parts that started, not delivering an answer and not raised by the host
 * - for the next-move check (INF-3846 piece 2). One seek on the parent's
 * done rows, never composing them, so a pass grows with live work only.
 */
export function earliestDonePartStart(
  db: AppDatabase,
  table: string,
  parentId: string,
): number | undefined {
  const row = prepared(
    db,
    `SELECT MIN(started_at) AS at FROM ${table}
     WHERE parent_id = ? AND status = 'done' AND kind = 'work' AND started_at IS NOT NULL
       AND COALESCE(json_extract(shape_json, '$.deliverable'), '') != 'answer'
       AND COALESCE(json_extract(shape_json, '$.kind_source'), '') NOT LIKE 'host:%'`,
  ).get(parentId) as { at: number | null };
  return row.at ?? undefined;
}

/** When the last work this task waits on through a `blocks` link closed, without composing it. */
export function latestBlockerClose(db: AppDatabase, id: string): number | undefined {
  const row = prepared(
    db,
    `SELECT MAX(blocker.closed_at) AS at FROM task_links AS link
     JOIN tasks AS blocker ON blocker.id = link.from_id
     WHERE link.to_id = ? AND link.type = 'blocks'`,
  ).get(id) as { at: number | null };
  return row.at ?? undefined;
}

/**
 * Rows missing the record invariants TaskService enforces (boot check),
 * counted through the index that holds only them: a full read of a long
 * record not yet in the system's cache took a third of a second.
 */
export function countMissingInvariants(db: AppDatabase): number {
  const row = db.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE ${MISSING_INVARIANTS}`).get() as {
    n: number;
  };
  return row.n;
}

/**
 * Every row's id and status, read through the index that covers them
 * (`tasks_status_reads`) without composing a record: the task board's
 * starting point for what each change moved a task from.
 */
export function statuses(db: AppDatabase): Map<string, TaskStatus> {
  const rows = prepared(db, `SELECT id, status FROM tasks WHERE ${EVERY_STATUS}`).all() as Pick<
    Row,
    "id" | "status"
  >[];
  return new Map(rows.map((row) => [row.id, row.status]));
}

/**
 * A row's priority and parent by its key, without composing a record:
 * the card stack's order reads these for every open card on each push.
 */
export function rankRow(
  db: AppDatabase,
  id: string,
): { priority: number; parentId: string | null } | undefined {
  // i18n-exempt: an SQL query, never shown to a person
  const row = prepared(db, "SELECT priority, parent_id FROM tasks WHERE id = ?").get(id) as
    | Pick<Row, "priority" | "parent_id">
    | undefined;
  return row ? { priority: row.priority, parentId: row.parent_id } : undefined;
}
