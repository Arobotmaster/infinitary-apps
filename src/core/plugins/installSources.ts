import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type Said, said } from "@shared/i18n/said";
import {
  type GitPlace,
  gitPathWithin,
  type InstallEntry,
  NPM_NAME,
  npmNameAllowed,
  parseInstallEntry,
  readGitPlace,
} from "@shared/installSources";
import {
  allSources,
  type ManagedPolicy,
  type ManagedPolicyOf,
  type POLICY_KEY_RULES,
} from "@shared/managedPolicy";
import { hostPlatform } from "../platform";
import type { PluginInstallSource } from "./pluginRecords";

/**
 * The administrator's limit on where added runbooks and panels come from
 * (`allowedInstallSources`, docs/managed-policy.md, "Install sources"): the
 * one judge the installer asks before it fetches and again at the click,
 * and that serving asks of every item added earlier.
 *
 * A source is allowed only when every policy source that names the key has
 * an entry that matches it; a policy no source of which names the key sets
 * no limit, and one with an unreadable source allows nothing, as for every
 * allow list. An entry this version cannot read never reaches here: the
 * reader lists it on its source and it allows nothing.
 */

/** Where an add comes from, as the policy reads it. */
export type SourcePlace =
  | { kind: "folder"; path: string }
  | { kind: "git"; place: GitPlace }
  | { kind: "npm"; name: string }
  /** A source no entry can match: a transport helper, another scheme, a relative path, a spec npm reads as something other than a registry package. */
  | { kind: "none" };

/** What the policy says about one add: allowed (with the registry an npm pack must name) or refused. */
export type SourceVerdict =
  | { allowed: true; registry?: string }
  /** `entries` is every entry the sources list, or null when a source could not be read. */
  | { allowed: false; refusal: string; entries: readonly string[] | null };

const KEY = "allowedInstallSources";

/** Each policy source's own entries for the key, or null when none names it; "unreadable" for a source that could not be read. */
type Lists = { lists: InstallEntry[][] } | { unreadable: true } | null;

function listsOf(policy: ManagedPolicyOf<typeof POLICY_KEY_RULES>): Lists {
  const sources = allSources(policy);
  if (sources.some((source) => source.state === "unreadable")) return { unreadable: true };
  const named = sources
    .map((source) => source.values[KEY])
    .filter((list): list is string[] => Array.isArray(list));
  if (named.length === 0) return null;
  return {
    lists: named.map((list) =>
      list.map(parseInstallEntry).filter((entry): entry is InstallEntry => entry !== null),
    ),
  };
}

/** Whether the policy limits where adds come from at all. */
export function limitsSources(policy: ManagedPolicy): boolean {
  return listsOf(policy) !== null;
}

const winPaths = () => hostPlatform() === "win32";

/** Whether `path` is `folder` or inside it, as this system compares paths. */
function folderWithin(path: string, folder: string): boolean {
  const [p, f] = winPaths() ? [path.toLowerCase(), folder.toLowerCase()] : [path, folder];
  const rel = relative(f, p);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * A path with every link along it followed: the real path of the deepest
 * part that is there, with the rest after it. A folder entry is compared
 * both as written and as its real path, so an entry that is itself a link
 * still holds the folder it names.
 */
export function realFolder(path: string): string {
  let at = resolve(path);
  const rest: string[] = [];
  for (;;) {
    try {
      return join(realpathSync.native(at), ...rest.reverse());
    } catch {
      const up = dirname(at);
      if (up === at) return resolve(path);
      rest.push(basename(at));
      at = up;
    }
  }
}

function expandHome(text: string): string {
  return text === "~" || text.startsWith("~/") || text.startsWith("~\\")
    ? join(homedir(), text.slice(1))
    : text;
}

/** A local folder path as `realFolder` reads it, or none for a relative one. */
function folderPlace(text: string): SourcePlace {
  const expanded = expandHome(text.trim());
  return isAbsolute(expanded) ? { kind: "folder", path: realFolder(expanded) } : { kind: "none" };
}

/**
 * A git address as the policy reads it: https, ssh and `git@host:path` as a
 * host and a path; `file://` and a local repository path as the folder they
 * name; anything else - `ext::` and every other transport helper, http,
 * git:// - as a place no entry matches.
 */
export function gitSourceOf(address: string): SourcePlace {
  const text = address.trim();
  if (/^file:\/\//i.test(text)) {
    try {
      return { kind: "folder", path: realFolder(fileURLToPath(text)) };
    } catch {
      return { kind: "none" };
    }
  }
  if (text.includes("::")) return { kind: "none" };
  const place = readGitPlace(text);
  if (place) return { kind: "git", place };
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return { kind: "none" };
  return folderPlace(text);
}

/**
 * An npm spec as the policy reads it: only `<name>` or `<name>@<version,
 * range or tag>` of a registry package. npm's git, `github:`, tarball,
 * `file:`, folder and alias (`npm:`) specs, and a `user/repo` shorthand,
 * are places no entry matches.
 */
export function npmSourceOf(spec: string): SourcePlace {
  const text = spec.trim();
  const at = text.indexOf("@", 1);
  const name = at < 0 ? text : text.slice(0, at);
  const version = at < 0 ? "" : text.slice(at + 1);
  if (!NPM_NAME.test(name)) return { kind: "none" };
  if (at >= 0 && !/^[A-Za-z0-9.^~<>=*|+-]+$/.test(version)) return { kind: "none" };
  return { kind: "npm", name };
}

/** Where an add of `spec` from `source` comes from. */
export function sourcePlaceOf(source: PluginInstallSource, spec: string): SourcePlace {
  if (source === "path") return folderPlace(spec);
  if (source === "git") {
    const hash = spec.lastIndexOf("#");
    return gitSourceOf(hash > 0 ? spec.slice(0, hash) : spec);
  }
  return npmSourceOf(spec);
}

function entryMatches(entry: InstallEntry, place: SourcePlace, registry?: string): boolean {
  if (place.kind === "none") return false;
  if (entry.kind === "folder" && place.kind === "folder") {
    const named = resolve(entry.path);
    return folderWithin(place.path, named) || folderWithin(place.path, realFolder(named));
  }
  if (entry.kind === "git" && place.kind === "git")
    return entry.host === place.place.host && gitPathWithin(place.place.path, entry.path);
  if (entry.kind === "npm" && place.kind === "npm")
    return (
      npmNameAllowed(entry.name, place.name) &&
      (registry === undefined || entry.registry === registry)
    );
  return false;
}

/** The entries the policy lists, each once, for a refusal to name. */
function listed(policy: ManagedPolicy): string[] {
  return [...new Set(allSources(policy).flatMap((source) => source.values[KEY] ?? []))];
}

// i18n-exempt: the tool answer served to the first mate, a model; the click's note is `refusedAtClick`.
export const refusalWords = (entries: readonly string[]) =>
  entries.length > 0
    ? `your organization's policy (allowedInstallSources) allows adding runbooks and panels only from ${entries.join(", ")}.`
    : "your organization's policy (allowedInstallSources) allows adding runbooks and panels from nowhere.";

/** The note the click's second judgment leaves when it refuses an add (`PluginInstaller.runAdd`), worded where it is shown. */
export function refusedAtClick(
  title: string,
  { entries }: { entries: readonly string[] | null },
): Said {
  if (entries === null) return said("feedAddRefusedUnreadable", { title });
  if (entries.length === 0) return said("feedAddRefusedNowhere", { title });
  return said("feedAddRefusedSources", { title, entries: entries.join(", ") });
}

/**
 * Whether every place an add reaches is allowed. An npm add also needs a
 * registry every policy source allows it from: `registry` is the one it
 * was packed from, for an item already added, or none for one about to be
 * fetched, whose registry is then the first an entry names that every
 * source allows.
 */
export function judgeSource(
  policy: ManagedPolicy,
  places: readonly SourcePlace[],
  registry?: string | null,
): SourceVerdict {
  const read = listsOf(policy);
  if (read === null) return { allowed: true };
  if ("unreadable" in read)
    return {
      allowed: false,
      // i18n-exempt: as refusalWords.
      refusal:
        "a source of your organization's policy could not be read, so no runbook or panel may be added from anywhere (allowedInstallSources).",
      entries: null,
    };
  const { lists } = read;
  const entries = listed(policy);
  const refused = { allowed: false as const, refusal: refusalWords(entries), entries };
  // An npm item whose registry was never saved came from wherever the person's npm settings pointed.
  if (registry === null) return refused;
  const npm = places.find((place) => place.kind === "npm");
  const registries =
    registry !== undefined
      ? [registry]
      : npm
        ? [
            ...new Set(
              lists.flatMap((list) =>
                list.flatMap((entry) =>
                  entry.kind === "npm" && entryMatches(entry, npm) ? [entry.registry] : [],
                ),
              ),
            ),
          ]
        : [undefined];
  for (const at of registries) {
    const every = places.every((place) =>
      lists.every((list) => list.some((entry) => entryMatches(entry, place, at))),
    );
    if (every)
      return at === undefined || !npm ? { allowed: true } : { allowed: true, registry: at };
  }
  return refused;
}

/** A record of an item added earlier, as `blockedIds` reads it. */
export type AddedSource = {
  id: string;
  source: PluginInstallSource | null;
  spec: string | null;
  registry: string | null;
};

/**
 * Whether an item added earlier still comes from an allowed place: its
 * saved source and spec are judged again, an npm item by the registry it
 * was packed from. One with no saved source is never allowed under a limit.
 */
export function addedAllowed(policy: ManagedPolicy, added: AddedSource): boolean {
  if (!limitsSources(policy)) return true;
  if (!added.source || !added.spec) return false;
  const place = sourcePlaceOf(added.source, added.spec);
  return judgeSource(policy, [place], added.source === "npm" ? added.registry : undefined).allowed;
}

/** The ids of items added earlier that the policy no longer lets serve. */
export function blockedIds(policy: ManagedPolicy, added: readonly AddedSource[]): Set<string> {
  if (!limitsSources(policy)) return new Set();
  return new Set(added.filter((item) => !addedAllowed(policy, item)).map((item) => item.id));
}
