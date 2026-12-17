import { mkdirSync, realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { NPM_REGISTRY } from "@shared/installSources";
import { type ManagedPolicy, type PolicySource, policyOf } from "@shared/managedPolicy";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { blockedIds, judgeSource, sourcePlaceOf } from "./installSources";
import { PluginInstaller } from "./pluginInstaller";
import type { PluginInstallSource, PluginRecords } from "./pluginRecords";
import { type PluginFetchRequest, PluginSourceError } from "./pluginSource";

/**
 * The rule (approved plan INF-10462, part "policy-install-sources", and
 * docs/managed-policy.md, "Install sources"): nothing is fetched or served
 * from a source no allowed entry matches. Under `allowedInstallSources` an
 * add is fetched, and an item added earlier serves, only when every policy
 * source naming the key lists an entry that matches where it comes from -
 * an npm package also from one registry every such source allows - and no
 * source is unreadable; with no source naming the key nothing is limited.
 *
 * A bounded check on the real judge and the real installer: every source
 * shape below (folders through links, git addresses of every kind, npm specs
 * of every kind) against every policy of up to two sources, each listing up
 * to two of the entries below, or unreadable, or naming no limit. Which
 * entries match which source is typed here by hand from the rule's
 * sentences, never computed by the code under test.
 */

const root = realpathSync(scratchDir("infinitary-install-sources-"));
mkdirSync(join(root, "Approved", "team", "runbook-a"), { recursive: true });
mkdirSync(join(root, "Approved-old", "x"), { recursive: true });
mkdirSync(join(root, "Other", "x"), { recursive: true });
symlinkSync(join(root, "Approved"), join(root, "link-to-approved"));
symlinkSync(join(root, "Other"), join(root, "Approved", "escape"));

const EXAMPLE_REGISTRY = "https://npm.example.com/";

/** The pool of entries, by name, and each npm entry's registry. */
const ENTRIES = {
  approved: `folder:${root}/Approved`,
  approvedLink: `folder:${root}/link-to-approved`,
  github: "git:github.com/acme",
  tools: "git:git.example.com/team/tools.git",
  acme: "npm:@acme",
  acmeExample: `npm:@acme ${EXAMPLE_REGISTRY}`,
  leftPad: "npm:left-pad",
} as const;
type EntryName = keyof typeof ENTRIES;
const REGISTRY_OF: Partial<Record<EntryName, string>> = {
  acme: NPM_REGISTRY,
  acmeExample: EXAMPLE_REGISTRY,
  leftPad: NPM_REGISTRY,
};

type Case = { source: PluginInstallSource; spec: string; matches: EntryName[] };
const FOLDER: EntryName[] = ["approved", "approvedLink"];
const CASES: Case[] = [
  { source: "path", spec: `${root}/Approved/team/runbook-a`, matches: FOLDER },
  { source: "path", spec: `${root}/link-to-approved/team/runbook-a`, matches: FOLDER },
  { source: "path", spec: `${root}/Approved`, matches: FOLDER },
  // A link inside the folder that leads out of it.
  { source: "path", spec: `${root}/Approved/escape/x`, matches: [] },
  { source: "path", spec: `${root}/Approved-old/x`, matches: [] },
  { source: "path", spec: `${root}/Approved/../Other/x`, matches: [] },
  { source: "path", spec: `${root}/Approved/not-there-yet`, matches: FOLDER },
  { source: "path", spec: "Approved/team", matches: [] },
  { source: "git", spec: "https://github.com/acme/runbooks.git", matches: ["github"] },
  { source: "git", spec: "git@github.com:acme/runbooks", matches: ["github"] },
  { source: "git", spec: "ssh://git@github.com/acme/runbooks#v1", matches: ["github"] },
  { source: "git", spec: "https://GitHub.com/acme/", matches: ["github"] },
  { source: "git", spec: "https://github.com/acme-evil/runbooks", matches: [] },
  { source: "git", spec: "https://github.com.evil.test/acme/x", matches: [] },
  { source: "git", spec: "https://github.com/acme/../evil/x", matches: [] },
  { source: "git", spec: "https://github.com/acme%2F..%2Fevil/x", matches: [] },
  { source: "git", spec: "git@github.com:evil/x", matches: [] },
  { source: "git", spec: "https://git.example.com/team/tools/", matches: ["tools"] },
  { source: "git", spec: "https://git.example.com/team/tools-extra", matches: [] },
  { source: "git", spec: "https://git.example.com/team", matches: [] },
  { source: "git", spec: "ext::sh -c touch% /tmp/x", matches: [] },
  { source: "git", spec: "http://github.com/acme/x", matches: [] },
  { source: "git", spec: "git://github.com/acme/x", matches: [] },
  { source: "git", spec: `file://${root}/Approved/team/runbook-a`, matches: FOLDER },
  { source: "git", spec: `${root}/Approved/team/runbook-a`, matches: FOLDER },
  { source: "git", spec: `file://${root}/Other/x`, matches: [] },
  { source: "npm", spec: "@acme/token-meter", matches: ["acme", "acmeExample"] },
  { source: "npm", spec: "@acme/token-meter@^2.0.0", matches: ["acme", "acmeExample"] },
  { source: "npm", spec: "@acme-evil/token-meter", matches: [] },
  { source: "npm", spec: "left-pad@1.3.0", matches: ["leftPad"] },
  { source: "npm", spec: "left-pad-evil", matches: [] },
  { source: "npm", spec: "github:acme/token-meter", matches: [] },
  { source: "npm", spec: "acme/token-meter", matches: [] },
  { source: "npm", spec: "https://example.com/token-meter.tgz", matches: [] },
  { source: "npm", spec: "file:../token-meter", matches: [] },
  { source: "npm", spec: "token-meter@npm:@acme/token-meter", matches: [] },
  { source: "npm", spec: "@acme/token-meter@git+https://github.com/acme/x", matches: [] },
  { source: "npm", spec: `${root}/Approved/team/runbook-a`, matches: [] },
];

/** A source's list: unset (no limit from it), a list of entry names, or unreadable. */
type SourceList = undefined | EntryName[] | "unreadable";
const NAMES = Object.keys(ENTRIES) as EntryName[];
const LISTS: SourceList[] = [
  undefined,
  "unreadable",
  [],
  ...NAMES.map((name) => [name]),
  ...NAMES.flatMap((a, i) => NAMES.slice(i + 1).map((b): EntryName[] => [a, b])),
];
const POLICIES: SourceList[][] = [
  [],
  ...LISTS.map((list) => [list]),
  ...LISTS.flatMap((a) => LISTS.map((b) => [a, b])),
];

function policyFor(lists: readonly SourceList[]): ManagedPolicy {
  return policyOf(
    lists.map(
      (list, at): PolicySource => ({
        kind: "file",
        location: `/Library/Infinitary/policy-${at}.json`,
        state: list === "unreadable" ? "unreadable" : "read",
        values:
          list === undefined || list === "unreadable"
            ? {}
            : { allowedInstallSources: list.map((name) => ENTRIES[name]) },
        unknownKeys: [],
        unknownValues: [],
      }),
    ),
  );
}

/**
 * The rule's answer for one add: every registry under which it is allowed
 * (`undefined` for a source that names none), or none when it is refused.
 * `registry` is an added npm item's own; absent, any registry an entry names.
 */
function expected(
  lists: readonly SourceList[],
  c: Case,
  registry?: string | null,
): (string | undefined)[] {
  if (lists.includes("unreadable")) return [];
  const named = lists.filter((list): list is EntryName[] => Array.isArray(list));
  if (named.length === 0) return [undefined];
  if (c.source !== "npm")
    return named.every((list) => list.some((name) => c.matches.includes(name))) ? [undefined] : [];
  if (registry === null) return [];
  const registries = registry !== undefined ? [registry] : [EXAMPLE_REGISTRY, NPM_REGISTRY];
  return registries.filter((at) =>
    named.every((list) =>
      list.some((name) => c.matches.includes(name) && REGISTRY_OF[name] === at),
    ),
  );
}

describe("install sources: nothing is fetched or served from a source no allowed entry matches", () => {
  it("judges every source shape against every policy of up to two sources", () => {
    const wrong: string[] = [];
    for (const lists of POLICIES) {
      const policy = policyFor(lists);
      for (const c of CASES) {
        const want = expected(lists, c);
        const got = judgeSource(policy, [sourcePlaceOf(c.source, c.spec)]);
        const ok =
          want.length === 0
            ? !got.allowed
            : got.allowed && want.includes(got.allowed ? got.registry : undefined);
        if (!ok)
          wrong.push(`${JSON.stringify(lists)} ${c.source} ${c.spec}: ${JSON.stringify(got)}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("keeps every item added earlier from serving once no allowed entry matches it", () => {
    const wrong: string[] = [];
    const added = CASES.flatMap((c, at) =>
      (c.source === "npm" ? [NPM_REGISTRY, EXAMPLE_REGISTRY, null] : [null]).map((registry) => ({
        c,
        record: {
          id: `item-${at}-${registry ?? "none"}`,
          source: c.source,
          spec: c.spec,
          registry,
        },
      })),
    );
    for (const lists of POLICIES) {
      const blocked = blockedIds(
        policyFor(lists),
        added.map(({ record }) => record),
      );
      for (const { c, record } of added) {
        const allowed =
          expected(lists, c, c.source === "npm" ? record.registry : undefined).length > 0;
        if (allowed === blocked.has(record.id))
          wrong.push(`${JSON.stringify(lists)} ${record.id} ${c.spec}: blocked ${!allowed}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it("an item with no saved source serves only while nothing is limited", () => {
    const record = { id: "older", source: null, spec: null, registry: null };
    expect(blockedIds(policyFor([]), [record]).has("older")).toBe(false);
    expect(blockedIds(policyFor([["approved"]]), [record]).has("older")).toBe(true);
  });

  it("the installer fetches an add only when the rule allows it, from the registry the policy names", async () => {
    const staging = scratchDir("infinitary-install-sources-staging-");
    let policy = policyFor([]);
    const fetched: PluginFetchRequest[] = [];
    const installer = new PluginInstaller({
      records: { get: () => undefined } as unknown as PluginRecords,
      pluginsDir: join(staging, "plugins"),
      stagingDir: join(staging, "staging"),
      checkCacheDir: join(staging, "check"),
      store: {} as never,
      cards: { raise: () => {}, withdraw: () => {}, has: () => false },
      broadcast: () => {},
      refresh: async () => {},
      offPanel: async () => null,
      hasOwnPanel: async () => false,
      reservedIds: async () => [],
      panelsOn: () => true,
      policy: () => policy,
      // The person's git settings send no address elsewhere here; the rewrite has its own test.
      gitAddress: async (address) => address,
      fetch: async (request) => {
        fetched.push(request);
        throw new PluginSourceError("stopped after the fetch was asked for.");
      },
    } as ConstructorParameters<typeof PluginInstaller>[0]);
    const wrong: string[] = [];
    // One source of every list, and every pair the rule treats differently from one list.
    const bounded = POLICIES.filter((lists) => lists.length < 2);
    bounded.push(
      [["approved"], ["github"]],
      [["acme"], ["acmeExample"]],
      [
        ["acmeExample", "leftPad"],
        ["acme", "acmeExample"],
      ],
    );
    for (const lists of bounded) {
      policy = policyFor(lists);
      for (const c of CASES) {
        fetched.length = 0;
        const said = await installer.install({ source: c.source, spec: c.spec });
        const want = expected(lists, c);
        const ask = fetched[0];
        const ok =
          want.length === 0
            ? fetched.length === 0 && said.includes("allowedInstallSources")
            : fetched.length === 1 && want.includes(ask?.registry);
        if (!ok)
          wrong.push(
            `${JSON.stringify(lists)} ${c.source} ${c.spec}: ${said} ${JSON.stringify(ask?.registry)}`,
          );
      }
    }
    expect(wrong).toEqual([]);
  });
});
