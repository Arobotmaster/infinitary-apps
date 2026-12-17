import type { IntegrationScope, PlaceFacts, SavedPlace, SavedScope } from "./writeAsk.ts";

/**
 * The one mapping between a call's place facts and the shape a saved yes
 * keeps them in (`SavedPlace`): place-approvals.json, a task's
 * integrationAllowances and its writeAsks hold the field `forge`, whose
 * container is `project`. Keeping that saved shape means a yes saved by an
 * earlier build reads as before and an older build reads a new one, so no
 * migration runs.
 */

export function savedPlace(place: PlaceFacts): SavedPlace {
  const { size, container, path, removes } = place;
  return {
    size: size === "container" ? "project" : size,
    ...(container !== undefined ? { project: container } : {}),
    path,
    removes,
  };
}

export function placeOfSaved(saved: SavedPlace | undefined): PlaceFacts | undefined {
  if (!saved) return undefined;
  const { size, project, path, removes } = saved;
  return {
    size: size === "project" ? "container" : size,
    ...(project !== undefined ? { container: project } : {}),
    path,
    removes,
  };
}

/** The scope a kept ask saves: its place in the saved shape; `screen` belongs to the call and is dropped. */
export function savedScope(scope: IntegrationScope): SavedScope {
  return {
    key: scope.key,
    words: scope.words,
    ...(scope.place ? { forge: savedPlace(scope.place) } : {}),
  };
}

/** A saved scope's place facts, absent on a scope saved with none. */
export function placeOf(scope: { forge?: SavedPlace } | undefined): PlaceFacts | undefined {
  return placeOfSaved(scope?.forge);
}
