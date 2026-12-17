import { z } from "zod";

/**
 * Where an administrator lets added runbooks and panels come from
 * (`allowedInstallSources`, docs/managed-policy.md, "Install sources"). An
 * entry is one string, so every policy source holds it the same way: a Mac
 * profile's `<string>`, a Windows list's item, a JSON string.
 *
 * - `folder:<absolute path>`: a folder and everything inside it;
 * - `git:<host>[/<path>]`: a git host, or a path on it, matched on a path
 *   boundary; an https, ssh or `git@host:path` address reads the same;
 * - `npm:<@scope or exact name>[ <https registry>]`: a registry package by
 *   its scope or its exact name, packed from that registry, else npm's own.
 */
export type InstallEntry =
  | { readonly kind: "folder"; readonly path: string }
  | { readonly kind: "git"; readonly host: string; readonly path: readonly string[] }
  | { readonly kind: "npm"; readonly name: string; readonly registry: string };

/** npm's own registry: where a package comes from when an entry names none. */
export const NPM_REGISTRY = "https://registry.npmjs.org/";

/** A git address read as a host and a path, or null when it is not one. */
export type GitPlace = { host: string; path: string[] };

/**
 * A path's segments with `.git` and a trailing slash dropped, or null for a
 * path that could name somewhere else once a server reads it: an empty, `.`
 * or `..` segment, an escape or a backslash.
 */
function gitSegments(path: string): string[] | null {
  const trimmed = path.replace(/^\/+/, "").replace(/\/+$/, "");
  if (!trimmed) return [];
  if (/[%\\\s]/.test(trimmed)) return null;
  const segments = trimmed.replace(/\.git$/, "").split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === ".."))
    return null;
  return segments;
}

const GIT_HOST = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;

/**
 * An https or ssh address, or `[user@]host:path`, as a host and a path; any
 * other address - another scheme, a transport helper, a local path - is
 * not a git place (`gitSourceOf` reads those as folders or as nothing).
 */
export function readGitPlace(address: string): GitPlace | null {
  const text = address.trim();
  const url = /^(https|ssh|git\+ssh|ssh\+git):\/\//i.test(text) ? safeUrl(text) : null;
  if (url) {
    const host = url.hostname.toLowerCase();
    const path = gitSegments(url.pathname);
    return GIT_HOST.test(host) && path ? { host, path } : null;
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || text.includes("::")) return null;
  // git reads `host:path` as ssh only while no slash comes before the colon.
  const scp = /^(?:[^@/:\s]+@)?([^/:\s]+):(.*)$/.exec(text);
  if (!scp || /^[A-Za-z]$/.test(scp[1] ?? "")) return null;
  const host = (scp[1] ?? "").toLowerCase();
  const path = gitSegments(scp[2] ?? "");
  return GIT_HOST.test(host) && path ? { host, path } : null;
}

/** A bare `host[/path]` entry, or any address `readGitPlace` reads. */
function readGitEntry(text: string): GitPlace | null {
  if (/^[a-z0-9.-]+(\/|$)/i.test(text) && !text.includes(":")) {
    const slash = text.indexOf("/");
    const host = (slash < 0 ? text : text.slice(0, slash)).toLowerCase();
    const path = gitSegments(slash < 0 ? "" : text.slice(slash));
    return GIT_HOST.test(host) && path ? { host, path } : null;
  }
  return readGitPlace(text);
}

function safeUrl(text: string): URL | null {
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

/** An https registry address, ending in one slash, or null. */
export function registryAddress(text: string): string | null {
  const url = safeUrl(text.trim());
  if (url?.protocol !== "https:" || url.username || url.password) return null;
  if (url.search || url.hash) return null;
  return url.href.endsWith("/") ? url.href : `${url.href}/`;
}

const NPM_PART = "[a-z0-9][a-z0-9._~-]*";
const NPM_SCOPE = new RegExp(`^@${NPM_PART}$`);
export const NPM_NAME = new RegExp(`^(?:@${NPM_PART}/)?${NPM_PART}$`);

/** One entry as an administrator writes it, or null when it is none this version reads. */
export function parseInstallEntry(text: string): InstallEntry | null {
  const colon = text.indexOf(":");
  if (colon < 0) return null;
  const kind = text.slice(0, colon).trim().toLowerCase();
  const rest = text.slice(colon + 1).trim();
  if (!rest) return null;
  if (kind === "folder") {
    // Absolute on any system: a Mac or Linux path, a Windows drive or share.
    if (!/^(\/|[A-Za-z]:[\\/]|\\\\)/.test(rest)) return null;
    return { kind: "folder", path: rest };
  }
  if (kind === "git") {
    const place = readGitEntry(rest);
    return place ? { kind: "git", ...place } : null;
  }
  if (kind === "npm") {
    const [name = "", registry, ...more] = rest.split(/\s+/);
    if (more.length > 0 || !(NPM_SCOPE.test(name) || NPM_NAME.test(name))) return null;
    const address = registry === undefined ? NPM_REGISTRY : registryAddress(registry);
    return address ? { kind: "npm", name, registry: address } : null;
  }
  return null;
}

/** The policy's item: an entry this version reads; any other is listed and allows nothing. */
export const installEntrySchema = z
  .string()
  // i18n-exempt: the policy reader's own issue text, listed for an administrator in the policy view.
  .refine((text) => parseInstallEntry(text) !== null, "not an install source entry");

/** Whether `path` is `within`'s path or a path under it, segment by segment. */
export function gitPathWithin(path: readonly string[], within: readonly string[]): boolean {
  return within.length <= path.length && within.every((segment, i) => path[i] === segment);
}

/** Whether a registry package `name` is one an npm entry names, by scope or exactly. */
export function npmNameAllowed(entryName: string, name: string): boolean {
  return entryName.includes("/") || !entryName.startsWith("@")
    ? entryName === name
    : name.startsWith(`${entryName}/`);
}
