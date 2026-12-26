import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { levelWordInSentence } from "@shared/levelWords";
import {
  type CustomGroupMember,
  type CustomModelGroupEdit,
  customGroupMemberKey,
  type ModelSlotsView,
  reasoningChoiceSchema,
  SLOTS,
  type Slot,
  type SlotModelView,
  slotSchema,
} from "@shared/modelSlots";
import { reasoningWord } from "@shared/reasoning";
import { type ReactNode, useEffect, useId, useState } from "react";
import { Button, Input, Switch } from "../design";

type GroupView = NonNullable<ModelSlotsView["customGroups"]>;
type OnEdit = (edit: CustomModelGroupEdit) => Promise<boolean>;
type Group = GroupView["groups"][number];

export function customGroupComputerName(member: { place?: string }): string {
  return member.place ?? m.settingsDevicesThisComputerAlone();
}

export function CustomModelGroups({ view, onEdit }: { view: GroupView; onEdit: OnEdit }) {
  const [draft, setDraft] = useState<Group | "new" | null>(null);
  const occupied = new Set(view.groups.flatMap((group) => group.members.map(customGroupMemberKey)));
  const freeDevices = new Set(
    view.connections
      .filter((connection) => !occupied.has(customGroupMemberKey(connection)))
      .map((connection) => connection.deviceId),
  );
  if (!view.groups.length && freeDevices.size < 2) return null;
  return (
    <details className="fm-models-custom-group">
      <summary>{m.settingsCustomGroups()}</summary>
      {draft ? (
        <GroupForm
          key={draft === "new" ? "new" : draft.id}
          group={draft === "new" ? undefined : draft}
          view={view}
          onClose={() => setDraft(null)}
          onEdit={onEdit}
        />
      ) : (
        <div className="fm-models-group-stack">
          {view.groups.map((group) => (
            <div key={group.id} className="fm-models-group-line">
              <span>{group.name}</span>
              <Button
                size="sm"
                variant="ghost"
                aria-label={m.settingsCustomGroupEdit({ name: group.name })}
                onClick={() => setDraft(group)}
              >
                {m.accountsCustomApiEdit()}
              </Button>
            </div>
          ))}
          {freeDevices.size >= 2 && (
            <div>
              <Button size="sm" variant="secondary" onClick={() => setDraft("new")}>
                {m.settingsCustomGroupAdd()}
              </Button>
            </div>
          )}
        </div>
      )}
    </details>
  );
}

function GroupForm({
  group,
  view,
  onClose,
  onEdit,
}: {
  group?: Group;
  view: GroupView;
  onClose: () => void;
  onEdit: OnEdit;
}) {
  const nameId = useId();
  const [name, setName] = useState(group?.name ?? "");
  const [members, setMembers] = useState(group?.members ?? []);
  const [removing, setRemoving] = useState(false);
  const [computerNames, setComputerNames] = useState(new Map<string, string>());
  const occupied = new Set(
    view.groups
      .filter((other) => other.id !== group?.id)
      .flatMap((other) => other.members.map(customGroupMemberKey)),
  );
  const connections = view.connections.filter(
    (connection) => !occupied.has(customGroupMemberKey(connection)),
  );
  const shown = new Set(connections.map(customGroupMemberKey));
  const offline = group?.members.filter((member) => !shown.has(customGroupMemberKey(member))) ?? [];
  const needsComputerNames = offline.some((member) => member.deviceId !== null);
  useEffect(() => {
    if (!needsComputerNames) return;
    let current = true;
    void window.infinitary.devices.list().then(
      (devices) => {
        if (current) setComputerNames(new Map(devices.map(({ id, name }) => [id, name])));
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, [needsComputerNames]);
  const checked = (member: CustomGroupMember) =>
    members.some((entry) => customGroupMemberKey(entry) === customGroupMemberKey(member));
  const change = (member: CustomGroupMember, checked: boolean) => {
    setMembers((current) => {
      const others = current.filter((entry) => entry.deviceId !== member.deviceId);
      return checked ? [...others, member] : others;
    });
  };
  const save = async () => {
    if (await onEdit({ kind: "save", id: group?.id, name, members })) onClose();
  };
  const remove = async (id: string) => {
    if (await onEdit({ kind: "remove", id })) onClose();
  };
  return (
    <form
      className="fm-models-group-stack"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label className="fm-models-group-stack" htmlFor={nameId}>
        <span>{m.settingsCustomGroupName()}</span>
        <Input
          id={nameId}
          value={name}
          onChange={(event) => setName(event.target.value)}
          required
          maxLength={80}
        />
      </label>
      <fieldset className="fm-models-group-stack">
        <legend>{m.settingsCustomGroupConnections()}</legend>
        {connections.map(({ label, place, deviceId, provider }) => {
          const member = { deviceId, provider };
          return (
            <label key={customGroupMemberKey(member)} className="fm-models-group-line">
              <input
                type="checkbox"
                checked={checked(member)}
                onChange={(event) => change(member, event.target.checked)}
              />
              <span>
                {label} <span className="fm-models-hint">{customGroupComputerName({ place })}</span>
              </span>
            </label>
          );
        })}
        {offline.map((member, index) => {
          const computer =
            member.deviceId === null
              ? customGroupComputerName({})
              : computerNames.get(member.deviceId);
          return (
            <label key={customGroupMemberKey(member)} className="fm-models-group-line">
              <input
                type="checkbox"
                checked={checked(member)}
                onChange={(event) => change(member, event.target.checked)}
              />
              <span>
                {computer ?? formatNumber(index + 1)}{" "}
                <span className="fm-models-hint">{m.settingsCustomGroupOffline()}</span>
              </span>
            </label>
          );
        })}
      </fieldset>
      {!group && <p className="fm-models-hint">{m.settingsCustomGroupNewLevels()}</p>}
      <div className="fm-models-group-line">
        <Button type="submit" size="sm" disabled={!name.trim() || members.length < 2}>
          {m.accountsCustomApiSave()}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>
          {m.accountsCustomApiCancel()}
        </Button>
        {group && !removing && (
          <Button type="button" size="sm" variant="ghost" onClick={() => setRemoving(true)}>
            {m.settingsCustomGroupRemove()}
          </Button>
        )}
      </div>
      {group && removing && (
        <div className="fm-models-group-stack">
          <p className="fm-models-hint">{m.settingsCustomGroupRemoveNote()}</p>
          <div className="fm-models-group-line">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => void remove(group.id)}
            >
              {m.settingsCustomGroupRemove()}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setRemoving(false)}>
              {m.accountsCustomApiCancel()}
            </Button>
          </div>
        </div>
      )}
    </form>
  );
}

export function CustomGroupComputer({
  model,
  shared,
  onEdit,
  pin,
}: {
  model: SlotModelView;
  shared: NonNullable<SlotModelView["shared"]>;
  onEdit: OnEdit;
  pin: (deviceId: string | null) => ReactNode;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const selectedComputer =
    shared.computers.find((row) => row.deviceId === selected) ?? shared.computers[0];
  const [reasoningSlot, setReasoningSlot] = useState<Slot>("medium");
  if (!selectedComputer) return null;
  const levels = selectedComputer.slot ? [selectedComputer.slot] : model.slots;
  const slot = levels.includes(reasoningSlot) ? reasoningSlot : levels[0];
  const save = (change: Extract<CustomModelGroupEdit, { kind: "computer" }>["change"]) =>
    onEdit({
      kind: "computer",
      id: shared.id,
      deviceId: selectedComputer.deviceId,
      model: model.id,
      change,
    });
  return (
    <div className="fm-models-group-stack fm-models-custom-computer">
      <label className="fm-models-group-stack">
        <span>{m.settingsCustomGroupComputer()}</span>
        <select
          value={selectedComputer.deviceId ?? ""}
          onChange={(event) => setSelected(event.target.value || null)}
        >
          {shared.computers.map((computer) => (
            <option key={computer.deviceId ?? ""} value={computer.deviceId ?? ""}>
              {customGroupComputerName(computer)}
            </option>
          ))}
        </select>
      </label>
      <div className="fm-models-panel-row fm-models-computer-control">
        <span>{m.settingsCustomGroupEnabled()}</span>
        <Switch
          aria-label={m.settingsCustomGroupEnabled()}
          checked={selectedComputer.enabled !== false}
          onChange={(value) => void save({ kind: "enabled", value })}
        />
      </div>
      {pin(selectedComputer.deviceId)}
      <label className="fm-models-group-stack">
        <span>{m.settingsCustomGroupLevel()}</span>
        <select
          value={selectedComputer.slot ?? ""}
          onChange={(event) => {
            const value = slotSchema.safeParse(event.target.value);
            void save({ kind: "slot", value: value.success ? value.data : null });
          }}
        >
          <option value="">{m.settingsCustomGroupInherit()}</option>
          {SLOTS.map((choice) => (
            <option key={choice} value={choice}>
              {levelWordInSentence(choice)}
            </option>
          ))}
        </select>
      </label>
      {slot && selectedComputer.capabilities && selectedComputer.capabilities.levels.length > 0 && (
        <>
          {levels.length > 1 && (
            <label className="fm-models-group-stack">
              <span>{m.settingsCustomGroupReasoningAt()}</span>
              <select
                value={slot}
                onChange={(event) => {
                  const value = slotSchema.safeParse(event.target.value);
                  if (value.success) setReasoningSlot(value.data);
                }}
              >
                {levels.map((choice) => (
                  <option key={choice} value={choice}>
                    {levelWordInSentence(choice)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="fm-models-group-stack">
            <span>{m.uiTaskFactsReasoning()}</span>
            <select
              value={selectedComputer.reasoning?.[slot] ?? ""}
              onChange={(event) => {
                const value = reasoningChoiceSchema.safeParse(event.target.value);
                void save({ kind: "reasoning", slot, value: value.success ? value.data : null });
              }}
            >
              <option value="">{m.settingsCustomGroupInherit()}</option>
              {selectedComputer.capabilities.levels.map((level) => (
                <option key={level} value={level}>
                  {reasoningWord({ level })}
                </option>
              ))}
            </select>
          </label>
        </>
      )}
    </div>
  );
}
