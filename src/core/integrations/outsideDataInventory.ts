import type { KeptOutsideData } from "@shared/savedOutsideData";
import type { LegacyCalls } from "../storage/outsideDataScrub";
import type { IntegrationBinding } from "./binding";
import type { IntegrationSettingsStore } from "./store";

/** Each fenced kind kept for a while, and for how long (`IntegrationBinding.kept`). */
export function keptOutsideKinds(bindings: readonly IntegrationBinding[]): KeptOutsideData[] {
  return bindings.flatMap(({ fence, kept }) =>
    fence && kept ? [{ label: fence, days: kept.days, what: kept.what }] : [],
  );
}

/**
 * The names a call reached each kept kind by before its words were
 * fenced: its identity, its connections' ids and their names now
 * (`LegacyCalls`).
 */
export function legacyOutsideCalls(
  bindings: readonly IntegrationBinding[],
  store: IntegrationSettingsStore,
): LegacyCalls[] {
  const settings = store.read();
  return bindings.flatMap((binding) => {
    if (!binding.fence || !binding.kept) return [];
    const ids = [
      ...(binding.identity ? [binding.identity.id] : []),
      ...binding.connections().map((connection) => connection.id),
    ];
    const names = new Set([
      ...ids,
      ...(binding.identity ? [binding.identity.name] : []),
      ...ids.flatMap((id) => settings[id]?.name ?? []),
    ]);
    return [{ label: binding.fence, names: [...names] }];
  });
}
