import { partsStatusOf } from "@shared/recordAttention";
import type { TaskView } from "@shared/tasks";

/**
 * Each view's `partsStatus` read from the views of its parts among these
 * (INF-6805's plan, piece 2): a part's own status word is read only once its
 * own parts are settled, so a parent of a parent follows its deepest work.
 * A finished part passes up the open work under it in its place (INF-13436's
 * plan, the captain's answer "the mark reads the same work as the bar"), so
 * a plan answered with its builds filed under it still lends them to its
 * parent. A part the views leave out is not counted. Answers the views whose
 * `partsStatus` moved, each a new object; every other view keeps its
 * identity, so a board push carries only the parents that moved.
 */
export function settlePartsStatus(views: ReadonlyMap<string, TaskView>): Map<string, TaskView> {
  const walk = partsWalk(views);
  for (const id of views.keys()) walk.settle(id);
  return walk.moved;
}

/**
 * The open work under a parent's finished parts, as `settlePartsStatus`
 * passes it up, through the same walk: down each line from a finished part,
 * the nearest open task, through finished parts of their own. The record's
 * parts sentence counts these beside the open parts, so it names the work
 * its status word reads (INF-13436's plan; the captain's answer "Count the
 * work under finished parts in the sentence too"). A task the views leave
 * out is not counted.
 */
export function openWorkUnderFinished(
  parts: readonly TaskView[],
  views: ReadonlyMap<string, TaskView>,
): TaskView[] {
  const walk = partsWalk(views);
  return parts
    .filter((part) => part.status === "done" || part.status === "dropped")
    .flatMap((part) => walk.liveUnder(walk.settle(part.id)));
}

function partsWalk(views: ReadonlyMap<string, TaskView>) {
  const partIds = new Map<string, string[]>();
  for (const view of views.values()) {
    if (!view.parentId || !views.has(view.parentId)) continue;
    const ids = partIds.get(view.parentId);
    if (ids) ids.push(view.id);
    else partIds.set(view.parentId, [view.id]);
  }
  const settled = new Map<string, TaskView>();
  const moved = new Map<string, TaskView>();
  // A row met again while its own parts are read would be a loop of parents,
  // which the graph refuses to write; it is read as it stands rather than
  // recursing without end.
  const reading = new Set<string>();
  const settle = (id: string): TaskView => {
    const done = settled.get(id);
    if (done) return done;
    const view = views.get(id) as TaskView;
    if (reading.has(id)) return view;
    reading.add(id);
    const ids = partIds.get(id) ?? [];
    const parts = ids.flatMap((part) => liveUnder(settle(part)));
    const status = ids.length > 0 ? partsStatusOf(view, parts) : undefined;
    let next = view;
    if (view.partsStatus !== status) {
      const { partsStatus: _was, ...rest } = view;
      next = status ? { ...rest, partsStatus: status } : rest;
      moved.set(id, next);
    }
    settled.set(id, next);
    return next;
  };
  // An open part reads as itself; a finished one as the open work under it,
  // through finished parts of its own, each already settled.
  const liveUnder = (part: TaskView, depth = 0): TaskView[] => {
    if (part.status !== "done" && part.status !== "dropped") return [part];
    if (depth >= 64) return [];
    return (partIds.get(part.id) ?? []).flatMap((id) => liveUnder(settle(id), depth + 1));
  };
  return { settle, liveUnder, moved };
}
