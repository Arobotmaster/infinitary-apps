import { existsSync, mkdirSync, realpathSync, symlinkSync, unlinkSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { UNMANAGED } from "@shared/managedPolicy";
import { describe, expect, it, vi } from "vitest";
import {
  harness,
  installSources,
  manifest,
  PANEL,
  restoreEnv,
} from "../../../tests/helpers/pluginInstallerHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { panelRemovalDeps, removePanel } from "../personal/panelRemoval";
import { ShellPreferencesService } from "../preferences/shellPreferences";
import { SettingsStore } from "../storage/settingsStore";
import { consentCardId } from "./pluginInstaller";
import { fetchPluginSource } from "./pluginSource";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// The approved plan INF-10462, part "policy-install-sources" (docs/managed-policy.md,
// "Install sources"). Which sources an entry matches is the bounded check's
// (installSources.bounded.test.ts); these follow one add through the real installer.
describe("adding under the organization's install sources", () => {
  it("judges the add again at the click, and adds nothing once the policy no longer allows it", async () => {
    let policy = UNMANAGED;
    const h = await harness({ policy: () => policy });
    const source = h.plugin("token-watch", { "manifest.json": manifest(), "panel.tsx": PANEL });
    policy = installSources([`folder:${join(h.root, "sources")}`]);
    try {
      expect(await h.installer.install({ source: "path", spec: source })).toContain(
        "The captain is asked on a card",
      );
      policy = installSources([`folder:${join(h.root, "approved")}`]);
      h.supervisor.cardActions.act(consentCardId("token-watch"), "add");
      await h.settled();
      expect(existsSync(join(h.paths.pluginsDir, "token-watch"))).toBe(false);
      expect(existsSync(join(h.paths.pluginsStagingDir, "token-watch"))).toBe(false);
      expect(h.records.get("token-watch")).toBeUndefined();
      expect(h.feed()).toEqual([]);
      const notes = h.events.flatMap((event) =>
        event.type === "firstmate_note" ? [{ text: event.text, said: event.said }] : [],
      );
      // A note a person reads, worded in their language from its fact.
      expect(notes).toEqual([
        {
          text: `Could not add "Token watch": your organization's policy allows adding runbooks and panels only from folder:${join(h.root, "approved")}.`,
          said: {
            m: "feedAddRefusedSources",
            a: { title: "Token watch", entries: `folder:${join(h.root, "approved")}` },
          },
        },
      ]);
    } finally {
      h.personal.dispose();
    }
  });

  it("serves no added panel the policy blocks, and lists it for Remove while panels are on", async () => {
    let policy = UNMANAGED;
    const h = await harness({ policy: () => policy });
    const source = h.plugin("token-watch", { "manifest.json": manifest(), "panel.tsx": PANEL });
    try {
      await h.installer.install({ source: "path", spec: source });
      h.supervisor.cardActions.act(consentCardId("token-watch"), "add");
      await h.settled();
      expect(h.installed().map((view) => view.id)).toEqual(["token-watch"]);
      expect(await h.personal.offPanels()).toEqual([]);

      policy = installSources([`folder:${join(h.root, "approved")}`]);
      await h.personal.refresh();
      expect(h.installed()).toEqual([]);
      const listed = await h.personal.offPanels();
      expect(listed).toMatchObject([
        { id: "token-watch", source: "installed", title: "Token watch", blocked: true },
      ]);
      const preferences = new ShellPreferencesService(new SettingsStore(h.db), () => {});
      const deps = panelRemovalDeps({
        personal: h.personal,
        pluginInstaller: h.installer,
        preferences,
        runbooks: h.books,
        tasks: { get: () => undefined },
        broadcastEvent: (event) => h.events.push(event),
      });
      expect(await removePanel(deps, "token-watch", listed[0])).toMatchObject({
        removed: true,
        title: "Token watch",
      });
      expect(existsSync(join(h.paths.pluginsDir, "token-watch"))).toBe(false);
      expect(h.records.get("token-watch")).toBeUndefined();
      expect(await h.personal.offPanels()).toEqual([]);
    } finally {
      h.personal.dispose();
    }
  });

  // Review finding F17: serving asks for the blocked set on the core's main
  // thread at every pull request read, story and crew brief, so judging a
  // folder source on disk (a network share can hold it for its timeout)
  // happens once per policy and per added item, not at each read.
  it("judges an added item's folder once per policy, and again after the policy or the added items change", async () => {
    let policy = UNMANAGED;
    const h = await harness({ policy: () => policy });
    const source = h.plugin("token-watch", { "manifest.json": manifest(), "panel.tsx": PANEL });
    const approved = join(h.root, "approved");
    try {
      await h.installer.install({ source: "path", spec: source });
      h.supervisor.cardActions.act(consentCardId("token-watch"), "add");
      await h.settled();
      // The entry names a link to the folder the panel came from, so allowing it reads the disk.
      symlinkSync(join(h.root, "sources"), approved);
      policy = installSources([`folder:${approved}`]);
      expect([...h.records.blocked()]).toEqual([]);

      // The link now leads elsewhere; the same policy keeps the answer it judged.
      unlinkSync(approved);
      mkdirSync(approved);
      expect([...h.records.blocked()]).toEqual([]);

      // The policy changes, with the same words: the folder is judged again.
      policy = installSources([`folder:${approved}`]);
      expect([...h.records.blocked()]).toEqual(["token-watch"]);

      // The added items change: the panel goes, so nothing is blocked.
      h.records.delete("token-watch");
      expect([...h.records.blocked()]).toEqual([]);
    } finally {
      h.personal.dispose();
    }
  });

  // docs/saved-data-compatibility.md, "The registry an added npm item was
  // packed from": an npm panel added before the policy kept its registry is
  // blocked under a limit, and adding it again at the same version saves the
  // registry the policy names, so it serves again.
  it("serves an npm panel added before its registry was kept once it is added again", async () => {
    let policy = UNMANAGED;
    let folder = "";
    const h = await harness({
      policy: () => policy,
      // The registry's package as npm's pack names and unpacks it; the pack itself has its own test below.
      fetch: async (request) => ({
        ...(await fetchPluginSource({ ...request, source: "path", spec: folder })),
        pinned: "@acme/token-watch@1.0.0 sha512-tokenwatch",
        suggestedId: "token-watch",
        identity: "@acme/token-watch",
      }),
    });
    folder = h.plugin("token-watch", { "manifest.json": manifest(), "panel.tsx": PANEL });
    const add = { source: "npm" as const, spec: "@acme/token-watch@1.0.0" };
    try {
      await h.installer.install(add);
      h.supervisor.cardActions.act(consentCardId("token-watch"), "add");
      await h.settled();
      expect(h.records.get("token-watch")?.registry).toBeNull();

      policy = installSources(["npm:@acme"]);
      await h.personal.refresh();
      expect(h.installed()).toEqual([]);

      // It asks for nothing new, so it goes in as an update without a card.
      expect(await h.installer.install(add)).not.toContain("already added");
      await h.settled();
      expect(h.records.get("token-watch")?.registry).toBe("https://registry.npmjs.org/");
      expect(h.installed().map((view) => view.id)).toEqual(["token-watch"]);
    } finally {
      h.personal.dispose();
    }
  });

  it("judges a git address where the person's git settings send it too", async () => {
    const h = await harness({ policy: () => installSources(["git:github.com/acme"]) });
    const repo = h.plugin("git-watch", { "manifest.json": manifest(), "panel.tsx": PANEL });
    const saved = {
      count: process.env.GIT_CONFIG_COUNT,
      key: process.env.GIT_CONFIG_KEY_0,
      value: process.env.GIT_CONFIG_VALUE_0,
    };
    // url.<base>.insteadOf as a person's git settings would hold it, given through git's own environment.
    process.env.GIT_CONFIG_COUNT = "1";
    process.env.GIT_CONFIG_KEY_0 = `url.file://${h.root}/sources/.insteadOf`;
    process.env.GIT_CONFIG_VALUE_0 = "https://github.com/acme/";
    try {
      const said = await h.installer.install({
        source: "git",
        spec: "https://github.com/acme/git-watch",
      });
      expect(said).toBe(
        "Not added: your organization's policy (allowedInstallSources) allows adding runbooks and panels only from git:github.com/acme.",
      );
      expect(h.records.get("git-watch")).toBeUndefined();
      expect(h.cards().some((card) => card.id === consentCardId("git-watch"))).toBe(false);
      expect(existsSync(repo)).toBe(true);
    } finally {
      h.personal.dispose();
      restoreEnv("GIT_CONFIG_COUNT", saved.count);
      restoreEnv("GIT_CONFIG_KEY_0", saved.key);
      restoreEnv("GIT_CONFIG_VALUE_0", saved.value);
    }
  });

  // Integration budget (docs/test-cohorts.md): one npm boot, as the npm pack above.
  it("packs from the registry the policy names, whatever the person's npm settings say", async () => {
    const work = realpathSync(scratchDir("infinitary-npm-registry-"));
    const asked = { policy: [] as string[], person: [] as string[] };
    const serve = (log: string[]) =>
      createServer((request, response) => {
        log.push(`${request.method} ${request.url}`);
        response.writeHead(404).end();
      });
    const named = serve(asked.policy);
    const person = serve(asked.person);
    for (const server of [named, person])
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const at = (server: typeof named) =>
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    const saved = {
      registry: process.env.npm_config_registry,
      scoped: process.env["npm_config_@acme:registry"],
      ci: process.env.CI,
    };
    process.env.npm_config_registry = at(person);
    process.env["npm_config_@acme:registry"] = at(person);
    process.env.CI = "false";
    try {
      await expect(
        fetchPluginSource({
          source: "npm",
          spec: "@acme/token-meter@2.0.0",
          workDir: work,
          registry: at(named),
        }),
      ).rejects.toThrow();
      expect(asked.policy.length).toBeGreaterThan(0);
      expect(asked.person).toEqual([]);
    } finally {
      restoreEnv("npm_config_registry", saved.registry);
      restoreEnv("npm_config_@acme:registry", saved.scoped);
      restoreEnv("CI", saved.ci);
      for (const server of [named, person]) await new Promise((resolve) => server.close(resolve));
    }
  }, 10_000);
});

/** The look panel fixture: a panel that changes the theme and the window's size. */
