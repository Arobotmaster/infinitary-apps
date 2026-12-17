import type { IntegrationScope, PlaceFacts } from "@shared/writeAsk";
import { expect, it } from "vitest";
import type { ApiDialect } from "../forge/api";
import type { IntegrationActionSpec } from "../integrations/binding";
import { forgeScope } from "../integrations/scopes";
import { lastingYes } from "./integrationYeses";

/**
 * Bounded check of rule R6 of the approved plan for one consent model
 * (part 1, carrying out the captain's INF-8231 gap 4 pick, "any kind
 * declares its place facts"): a removal, or a change to the container
 * itself, such as a repository's own settings, never gets a lasting yes,
 * whichever kind declares it. Every other change or send in a place keeps
 * Always allow here for that place, and a read keeps the whole action
 * (docs/integrations.md, "The rules").
 *
 * Every case: each forge dialect (4) with each method (5) on each of its
 * paths - the container itself, inside it, outside any, one that could
 * leave it - and each effect (3); and a test kind with no service code
 * declaring every size (4), removing or not (2), with a container or none
 * (2), under each effect (3).
 */

const EFFECTS = ["reads", "changes", "sends"] as const;
const METHODS = ["GET", "POST", "PATCH", "PUT", "DELETE"] as const;

/** Where each path lands, written from the forge's own API layout rather than read from `forgeScope`. */
type Where = "itself" | "inside" | "outside";
const PATHS: Record<ApiDialect, [string, Where][]> = {
  github: [
    ["/repos/octo/meterlab", "itself"],
    ["/repos/octo/meterlab/contents/a.csv", "inside"],
    ["/user/repos", "outside"],
    ["/repos/octo/meterlab/../../other/pulls", "outside"],
  ],
  gitlab: [
    ["/projects/octo%2Fmeterlab", "itself"],
    ["/projects/42/merge_requests/7/notes", "inside"],
    ["/groups/octo/projects", "outside"],
  ],
  bitbucket: [
    ["/repositories/octo/meterlab", "itself"],
    ["/repositories/octo/meterlab/pullrequests", "inside"],
    ["/workspaces/octo", "outside"],
  ],
  "bitbucket-data-center": [
    ["/rest/api/1.0/projects/KEY/repos/meterlab", "itself"],
    ["/rest/api/1.0/projects/KEY/repos/meterlab/pull-requests", "inside"],
    ["/rest/api/1.0/dashboard/pull-requests", "outside"],
  ],
};

function spec(effect: (typeof EFFECTS)[number], scope: (input: unknown) => IntegrationScope) {
  return { name: "write", effect, scope } as unknown as IntegrationActionSpec;
}

/** The answer the rule gives, from what the call does and where it lands. */
function expected(
  effect: (typeof EFFECTS)[number],
  removes: boolean,
  itself: boolean,
): "place" | "none" | undefined {
  if (effect === "reads") return undefined;
  return removes || itself ? "none" : "place";
}

it("keeps no lasting yes for a removal or the container itself on every forge", () => {
  let cases = 0;
  for (const [dialect, paths] of Object.entries(PATHS) as [ApiDialect, [string, Where][]][]) {
    const scopeOf = forgeScope(dialect);
    for (const [path, where] of paths)
      for (const method of METHODS)
        for (const effect of EFFECTS) {
          const scope = scopeOf({ method, path, body: "{}" });
          // A GET keeps one method in one place and declares no place facts, so a change or send action keeps its place.
          const want =
            method === "GET"
              ? effect === "reads"
                ? undefined
                : "place"
              : expected(effect, method === "DELETE", where === "itself");
          expect(
            lastingYes(spec(effect, scopeOf), scope),
            `${dialect} ${effect} ${method} ${path}`,
          ).toBe(want);
          cases += 1;
        }
  }
  expect(cases).toBe(13 * METHODS.length * EFFECTS.length);
});

it("keeps no lasting yes for a removal or the container itself, whatever kind declares it", () => {
  const SIZES: PlaceFacts["size"][] = ["changes", "removals", "container", "outside"];
  let cases = 0;
  for (const size of SIZES)
    for (const removes of [false, true])
      for (const container of [undefined, "team-channel"])
        for (const effect of EFFECTS) {
          const place: PlaceFacts = {
            size,
            path: "threads/9",
            removes,
            ...(container ? { container } : {}),
          };
          const declared = () => ({ key: `${size} ${removes}`, words: "a test place", place });
          expect(
            lastingYes(spec(effect, declared), declared()),
            `${effect} ${size} removes=${removes} container=${container}`,
          ).toBe(expected(effect, removes, size === "container"));
          cases += 1;
        }
  // A kind that declares no place keeps its place whole.
  const bare = () => ({ key: "k", words: "a test place" });
  expect(lastingYes(spec("sends", bare), bare())).toBe("place");
  expect(cases).toBe(4 * 2 * 2 * EFFECTS.length);
});
