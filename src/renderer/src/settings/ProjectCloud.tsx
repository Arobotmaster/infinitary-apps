import * as m from "@shared/i18n/messages.generated";
import { INTEGRATIONS_WORDS, type IntegrationsView } from "@shared/integrations";
import type { RepoView } from "@shared/repos";
import { CLOUD, type RunsIn } from "@shared/runsIn";
import type { DeviceSignIns } from "@shared/signIns";
import { type KeyboardEvent, type ReactNode, useEffect, useState } from "react";
import { openIntegrations } from "../app/shellCommands";
import { Button } from "../design";
import { CloudYes } from "./CloudIntegration";
import { type CloudRow, cloudRows, projectClouds } from "./cloudConnections";
import { PolicyRow } from "./PolicyRow";
import { ProjectRunsIn } from "./RunsIn";
import { SettingError } from "./settingRows";
import { useFocusAfter } from "./UsageConnectionRow";
import { useSettingSave } from "./useSettingSave";

const ALLOW_AT = "allow";

/**
 * A project's Runs in with what Cloud sandbox needs under it (design skill
 * `components/devices/RunsIn`; docs/worker-environments.md, "Cloud
 * sandboxes"): one yes before the project's code first goes to the accounts
 * that serve it, and then where its next task goes. The accounts themselves,
 * their limits and their keys are rows of Settings → Integrations. Runs in is
 * saved only after that yes, except where no account could be asked about.
 */
export function RunsInRows({
  repo,
  projectId,
  computers,
  error,
  onChoose,
}: {
  repo: RepoView;
  /** The project an account's Use on names. */
  projectId: string | null;
  computers: readonly DeviceSignIns[] | null;
  /** Why the last choice of Runs in was not made. */
  error?: string | undefined;
  onChoose: (runsIn: RunsIn) => void;
}) {
  const [asking, setAsking] = useState(false);
  const accounts = useSettingSave<IntegrationsView>(() => window.infinitary.integrations.list());
  const { apply, refresh, value: view } = accounts;
  useEffect(() => {
    void refresh();
    return window.infinitary.integrations.onChange(apply);
  }, [apply, refresh]);

  const connected = view ? cloudRows(view) : [];
  const { serving, open, asks } = projectClouds(connected, projectId, repo.id);
  const offered =
    connected.length > 0 || view?.addable.some(({ kind }) => kind === "cloud-sandboxes") === true;
  const saved = repo.runsIn === CLOUD;
  const chosen = asking || saved;
  // The first mate can save Cloud sandbox and never the yes, which then still waits here.
  const waits = view !== null && chosen && asks.length > 0;

  const focusAfter = useFocusAfter(() => document.body, [asking]);
  const leave = () => {
    setAsking(false);
    focusAfter("[data-runs-in]");
  };
  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !asking) return;
    // The settings window closes on Escape too; here it only closes the question.
    event.preventDefault();
    event.stopPropagation();
    leave();
  };
  const allow = async () => {
    const request = {
      ask: "allow" as const,
      ids: asks.map(({ id }) => id),
      repoIds: [repo.id],
    };
    const made = await accounts.save(
      async () => (await window.infinitary.integrations.cloud(request)).view,
      undefined,
      ALLOW_AT,
    );
    if (!made) return;
    setAsking(false);
    if (!saved) onChoose(CLOUD);
    focusAfter("[data-runs-in]");
  };

  return (
    <>
      <PolicyRow
        title={m.settingsProjectsRunsIn()}
        note={chosen ? m.settingsProjectsRunsInCloudNote() : m.settingsProjectsRunsInDescription()}
        line={
          saved && view && !waits ? (
            <Where open={open} serving={serving} connected={connected} />
          ) : undefined
        }
        error={error}
        control={
          <ProjectRunsIn
            repo={asking ? { ...repo, runsIn: CLOUD } : repo}
            computers={computers}
            cloud={offered}
            onKeyDown={closeOnEscape}
            onChoose={(runsIn) => {
              const first = runsIn === CLOUD && asks.length > 0;
              setAsking(first);
              if (!first && runsIn !== (repo.runsIn ?? null)) onChoose(runsIn);
            }}
          />
        }
      />
      {waits && (
        // biome-ignore lint/a11y/noStaticElementInteractions: Escape closes it from any of its own controls
        <div style={{ paddingBottom: "var(--space-3)" }} onKeyDown={closeOnEscape}>
          <CloudYes
            projects={[repo.name]}
            providers={asks.map(({ name }) => name)}
            busy={accounts.working?.includes(ALLOW_AT) === true}
            error={<SettingError error={accounts.errors?.[ALLOW_AT]} surface="cloud-allow" />}
            onAllow={() => void allow()}
            onLeave={saved ? undefined : leave}
            leaveWords={m.integrationsSignInCancel()}
          />
        </div>
      )}
    </>
  );
}

/** Where the next task goes, or what keeps it from going anywhere, with the way to change either. */
function Where({
  open,
  serving,
  connected,
}: {
  open: readonly CloudRow[];
  serving: readonly CloudRow[];
  connected: readonly CloudRow[];
}): ReactNode {
  const refused = serving.find((row) => !row.paused);
  const words = open.length
    ? open
        .map(({ name }) => name)
        .reduce((first, next) => m.settingsRunsInCloudThen({ first, next }))
    : refused
      ? m.integrationsCloudNewKeyWords({ provider: refused.name })
      : serving.length
        ? m.settingsRunsInCloudPaused()
        : connected.length
          ? m.settingsRunsInCloudNotServed()
          : m.settingsRunsInCloudNone();
  return (
    <span data-runs-in-cloud="">
      {words}{" "}
      <Button variant="ghost" size="sm" data-runs-in-integrations="" onClick={openIntegrations}>
        {INTEGRATIONS_WORDS.title}
      </Button>
    </span>
  );
}
