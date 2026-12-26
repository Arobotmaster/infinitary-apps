import { randomUUID } from "node:crypto";
import { isCustomApiProvider } from "@shared/customApi";
import * as m from "@shared/i18n/messages.generated";
import {
  type CustomGroupConnection,
  type CustomGroupMember,
  type CustomGroupPolicy,
  type CustomModelGroup,
  type CustomModelGroupEdit,
  customGroupMemberKey,
  customGroupProvider,
  type GroupSlotModelView,
  type ModelSlotsState,
  offeringKey,
  type Slot,
  type SlotModelView,
} from "@shared/modelSlots";
import type { AccountModels } from "./modelSlots";

function connectionFor(account: AccountModels): CustomGroupConnection {
  return {
    deviceId: account.deviceId ?? null,
    provider: account.providerId,
    label: account.accountLabel,
    ...(account.place ? { place: account.place } : {}),
  };
}

function groupOffering(group: CustomModelGroup, id: string): string {
  return offeringKey({ provider: customGroupProvider(group.id), id });
}

type GroupModel = Pick<AccountModels["models"][number], "provider" | "id">;

export class CustomModelGroups {
  private readonly memberGroups = new Map<string, CustomModelGroup>();

  constructor(private readonly state: ModelSlotsState) {
    for (const group of state.customGroups ?? []) {
      for (const member of group.members)
        this.memberGroups.set(customGroupMemberKey(member), group);
    }
  }

  isGroupKey(key: string): boolean {
    return (this.state.customGroups ?? []).some((group) =>
      key.startsWith(`${customGroupProvider(group.id)}/`),
    );
  }

  devicesOf(provider: string): (string | null)[] {
    return (this.state.customGroups ?? []).flatMap((group) =>
      group.members
        .filter((member) => member.provider === provider)
        .map((member) => member.deviceId),
    );
  }

  hasProvider(provider: string): boolean {
    return this.devicesOf(provider).length > 0;
  }

  on(model: GroupModel, deviceId: string | null) {
    const group = this.memberGroups.get(
      customGroupMemberKey({ provider: model.provider, deviceId }),
    );
    const policy = group?.policies.find(
      (row) => row.model === model.id && row.deviceId === deviceId,
    );
    const key = group ? groupOffering(group, model.id) : offeringKey(model);
    return { group, key, policy };
  }

  slotsOf(model: GroupModel, deviceId: string | null): Slot[] {
    const { policy, key } = this.on(model, deviceId);
    if (policy?.enabled === false) return [];
    return policy?.slot ? [policy.slot] : (this.state.assignments[key] ?? []);
  }

  sharedViews(
    accounts: readonly AccountModels[],
    rows: ReadonlyMap<string, SlotModelView>,
    reasoning: (
      key: string,
      capabilities: SlotModelView["reasoningCapabilities"],
    ) => SlotModelView["reasoning"],
  ) {
    const custom = accounts.filter((account) => isCustomApiProvider(account.providerId));
    const groups = (this.state.customGroups ?? []).map(({ id, name, members }) => ({
      id,
      name,
      members,
    }));
    const models = new Map<string, GroupSlotModelView>();
    for (const account of custom) {
      const deviceId = account.deviceId ?? null;
      for (const model of account.models) {
        const { group, key, policy } = this.on(model, deviceId);
        if (!group) continue;
        const member = offeringKey(model);
        const capabilities = model.reasoningCapabilities ?? rows.get(member)?.reasoningCapabilities;
        const previous = models.get(key);
        const merged = mergeCapabilities(previous?.reasoningCapabilities, capabilities);
        const computer = {
          deviceId,
          ...(account.place ? { place: account.place } : {}),
          ...(policy?.enabled === false ? { enabled: false as const } : {}),
          ...(policy?.slot ? { slot: policy.slot } : {}),
          ...(policy?.reasoning ? { reasoning: policy.reasoning } : {}),
          ...(capabilities ? { capabilities } : {}),
        };
        models.set(key, {
          provider: customGroupProvider(group.id),
          providerLabel: group.name,
          id: model.id,
          label: model.id,
          slots: this.state.assignments[key] ?? [],
          ...(merged ? { reasoningCapabilities: merged } : {}),
          reasoning: reasoning(key, merged),
          shared: {
            id: group.id,
            memberKeys: [...new Set([...(previous?.shared.memberKeys ?? []), member])],
            computers: [...(previous?.shared.computers ?? []), computer],
          },
        });
      }
    }
    return {
      groups,
      connections: custom.map(connectionFor),
      models: [...models.values()],
    };
  }
}

function mergeCapabilities(
  earlier: SlotModelView["reasoningCapabilities"],
  next: SlotModelView["reasoningCapabilities"],
): SlotModelView["reasoningCapabilities"] {
  if (!earlier || !next) return earlier ?? next;
  const fixed = earlier.fixed === next.fixed ? earlier.fixed : undefined;
  return {
    levels: [...new Set([...earlier.levels, ...next.levels])],
    ...(fixed ? { fixed } : {}),
    ...(earlier.persistent || next.persistent ? { persistent: true } : {}),
  };
}

function removeGroup(state: ModelSlotsState, id: string): void {
  state.customGroups = (state.customGroups ?? []).filter((group) => group.id !== id);
  const prefix = `${customGroupProvider(id)}/`;
  state.seen = state.seen.filter((key) => !key.startsWith(prefix));
  for (const entries of [state.assignments, state.reasoning, state.persistent]) {
    if (!entries) continue;
    for (const key of Object.keys(entries)) if (key.startsWith(prefix)) delete entries[key];
  }
}

export function forgetCustomGroupMember(state: ModelSlotsState, removed: CustomGroupMember): void {
  for (const group of state.customGroups ?? []) {
    const members = group.members.filter(
      (member) => member.provider !== removed.provider || member.deviceId !== removed.deviceId,
    );
    if (members.length === group.members.length) continue;
    if (members.length < 2) removeGroup(state, group.id);
    else {
      group.members = members;
      group.policies = group.policies.filter((policy) =>
        members.some((member) => member.deviceId === policy.deviceId),
      );
    }
  }
}

export function applyCustomModelGroupEdit(
  state: ModelSlotsState,
  accounts: readonly AccountModels[],
  edit: CustomModelGroupEdit,
  homeCapabilities?: (model: GroupModel) => SlotModelView["reasoningCapabilities"],
): void {
  state.customGroups ??= [];
  const groups = state.customGroups;
  const group = groups.find((entry) => entry.id === edit.id);
  if (edit.id && !group) throw new Error(m.settingsCustomGroupSaveFailed());
  switch (edit.kind) {
    case "save": {
      const chosen = new Set(edit.members.map((member) => member.deviceId));
      if (chosen.size !== edit.members.length) throw new Error(m.settingsCustomGroupConnections());
      const offered = new Set(
        accounts
          .filter((a) => isCustomApiProvider(a.providerId))
          .map((a) => customGroupMemberKey(connectionFor(a))),
      );
      const previous = new Set(group?.members.map(customGroupMemberKey));
      const taken = new Set(
        groups
          .filter((entry) => entry !== group)
          .flatMap((entry) => entry.members.map(customGroupMemberKey)),
      );
      for (const member of edit.members) {
        const key = customGroupMemberKey(member);
        if (taken.has(key) || (!previous.has(key) && !offered.has(key)))
          throw new Error(m.settingsCustomGroupSaveFailed());
      }
      if (group) {
        group.name = edit.name;
        group.members = edit.members;
        group.policies = group.policies.filter((policy) =>
          edit.members.some(
            (member) =>
              member.deviceId === policy.deviceId && previous.has(customGroupMemberKey(member)),
          ),
        );
      } else
        groups.push({ id: randomUUID(), name: edit.name, members: edit.members, policies: [] });
      return;
    }
    case "remove":
      removeGroup(state, edit.id);
      return;
    case "computer": {
      if (!group) throw new Error(m.settingsCustomGroupSaveFailed());
      const member = group.members.find((entry) => entry.deviceId === edit.deviceId);
      const account = accounts.find(
        (entry) =>
          (entry.deviceId ?? null) === edit.deviceId && entry.providerId === member?.provider,
      );
      const model = account?.models.find(
        (row) => row.provider === member?.provider && row.id === edit.model,
      );
      if (!model) throw new Error(m.settingsCustomGroupSaveFailed());
      const capabilities =
        model.reasoningCapabilities ??
        (edit.deviceId === null ? homeCapabilities?.(model) : undefined);
      const policy: CustomGroupPolicy = group.policies.find(
        (row) => row.deviceId === edit.deviceId && row.model === edit.model,
      ) ?? { deviceId: edit.deviceId, model: edit.model };
      const change = edit.change;
      if (change.kind === "enabled") {
        if (change.value) delete policy.enabled;
        else policy.enabled = false;
      } else if (change.kind === "slot") {
        if (change.value === null) delete policy.slot;
        else policy.slot = change.value;
      } else {
        if (change.value !== null && !capabilities?.levels.includes(change.value))
          throw new Error(m.settingsCustomGroupSaveFailed());
        policy.reasoning ??= {};
        const choices = policy.reasoning;
        if (change.value === null) delete choices[change.slot];
        else choices[change.slot] = change.value;
        if (!Object.keys(choices).length) delete policy.reasoning;
      }
      group.policies = group.policies.filter((row) => row !== policy);
      if (policy.enabled === false || policy.slot || policy.reasoning) group.policies.push(policy);
      return;
    }
  }
}
