import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { antigravityIdleSchema, worktreeCacheAgeSchema } from "@shared/resourceControls";
import { useEffect, useState } from "react";
import { SettingRow } from "./settingRows";
import { useSettingSave } from "./useSettingSave";

const selectStyle = {
  fontSize: "var(--text-sm)",
  color: "var(--fg-1)",
  background: "var(--bg-2)",
  border: "1px solid var(--line-1)",
  borderRadius: "var(--radius-m)",
  padding: "var(--space-2) var(--space-3)",
};

export function ResourceControlsRows() {
  const save = useSettingSave(() => window.infinitary.retention.resourceControls());
  useEffect(() => {
    void save.refresh();
  }, [save.refresh]);
  const [edited, setEdited] = useState<"idle" | "cache">("idle");
  const controls = save.value;
  if (!controls) return null;
  return (
    <>
      <SettingRow
        id="antigravity-idle"
        title={m.settingsGeneralAntigravityIdle()}
        description={m.settingsGeneralAntigravityIdleDescription()}
        error={edited === "idle" ? save.error : null}
        control={
          <select
            aria-label={m.settingsGeneralAntigravityIdle()}
            value={controls.antigravityIdle}
            disabled={save.saving}
            style={selectStyle}
            onChange={(event) => {
              const picked = antigravityIdleSchema.safeParse(event.target.value);
              if (picked.success) {
                setEdited("idle");
                void save.save(() =>
                  window.infinitary.retention.setResourceControls({ antigravityIdle: picked.data }),
                );
              }
            }}
          >
            <option value="never">{m.settingsPolicyOff()}</option>
            <option value="5-minutes">
              {m.devicesMoveSpanMinutes({ minutes: formatNumber(5) })}
            </option>
            <option value="15-minutes">
              {m.devicesMoveSpanMinutes({ minutes: formatNumber(15) })}
            </option>
          </select>
        }
      />
      <SettingRow
        id="worktree-cache-age"
        title={m.settingsGeneralWorktreeCacheAge()}
        description={m.settingsGeneralWorktreeCacheDescription()}
        error={edited === "cache" ? save.error : null}
        control={
          <select
            aria-label={m.settingsGeneralWorktreeCacheAge()}
            value={controls.worktreeCacheAge}
            disabled={save.saving}
            style={selectStyle}
            onChange={(event) => {
              const picked = worktreeCacheAgeSchema.safeParse(event.target.value);
              if (picked.success) {
                setEdited("cache");
                void save.save(() =>
                  window.infinitary.retention.setResourceControls({
                    worktreeCacheAge: picked.data,
                  }),
                );
              }
            }}
          >
            <option value="none">{m.settingsPolicyOff()}</option>
            <option value="day">{m.settingsGeneralWorktreeCacheDay()}</option>
            <option value="week">{m.settingsGeneralKeptFilesWeek()}</option>
          </select>
        }
      />
    </>
  );
}
