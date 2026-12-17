import { describe, expect, it, vi } from "vitest";
import { stub } from "../../../tests/helpers/githubForgeStub";
import type { Forge } from "./forge";
import { BitbucketForge } from "./providers/bitbucket/bitbucketForge";
import { DataCenterForge } from "./providers/bitbucket/dataCenterForge";
import { GitLabForge } from "./providers/gitlab/gitlabForge";

// Bounded check of outside issue #354's first half: a lookup that names a base answers only an
// open request from that branch onto that base, whatever else is open there, on every host. The
// report found GitHub asked for the branch alone, so a branch offered onto a second base answered
// the request onto the first. A lookup by number answers that request while it is open.
//
// Every list of up to three of the requests below, in every order, is open on a stand-in of each
// host, which answers the list its published API gives for the query it is sent. The answers
// expected are typed from the requests' own numbers and bases, never read from the code.

const BRANCH = "inf/one-branch";
const HEAD = "4f1c2a9be07d3c55a1e8b2f06d9c4a7e3b5d1f20";

type Open = { number: number; branch: string; base: string; from: "here" | "fork" | "here-out" };
const ONTO_MAIN: Open = { number: 1, branch: BRANCH, base: "main", from: "here" };
const ONTO_STAGING: Open = { number: 2, branch: BRANCH, base: "staging", from: "here" };
const ONTO_RELEASE: Open = { number: 3, branch: BRANCH, base: 'release/2.0&"x"', from: "here" };
const OTHER_BRANCH: Open = { number: 4, branch: "inf/other", base: "staging", from: "here" };
/** Another repository's branch of the same name, proposed here. */
const FORK_BRANCH: Open = { number: 5, branch: BRANCH, base: "staging", from: "fork" };
/** This repository's branch, proposed to the repository it was forked from. */
const TO_PARENT: Open = { number: 6, branch: BRANCH, base: "staging", from: "here-out" };

/** Every list of up to three of `requests`, in every order. */
function lists(requests: Open[], length = 3): Open[][] {
  if (length === 0) return [[]];
  return [
    [],
    ...requests.flatMap((first) =>
      lists(
        requests.filter((request) => request !== first),
        length - 1,
      ).map((rest) => [first, ...rest]),
    ),
  ];
}

type Host = {
  name: string;
  /** What this host's list could hold beside the branch's own requests. */
  others: Open[];
  make: (open: () => Open[]) => Promise<Forge>;
};

const answering =
  (list: (query: URLSearchParams) => unknown): typeof fetch =>
  async (input) =>
    Response.json(list(new URL(String(input)).searchParams));

const HOSTS: Host[] = [
  {
    name: "GitHub",
    others: [OTHER_BRANCH, FORK_BRANCH],
    make: async (open) => {
      const { forge } = await stub({
        // `head` names the owner and branch, `base` the branch it goes onto.
        "GET /repos/octo/meter/pulls": (request) => {
          const query = new URL(request.url, "http://stub").searchParams;
          const held = open().filter(
            (item) =>
              query.get("head") === `${item.from === "fork" ? "someone" : "octo"}:${item.branch}` &&
              (!query.has("base") || query.get("base") === item.base),
          );
          return {
            json: held.slice(0, Number(query.get("per_page") ?? 30)).map((item) => ({
              number: item.number,
              title: "fix: the meter",
              body: "Why",
              html_url: `https://github.com/octo/meter/pull/${item.number}`,
              head: { sha: HEAD, ref: item.branch },
              base: { ref: item.base },
            })),
          };
        },
      });
      return forge;
    },
  },
  {
    name: "GitLab",
    others: [OTHER_BRANCH, FORK_BRANCH],
    make: async (open) =>
      new GitLabForge(
        { kind: "gitlab", host: "gitlab.example.com", owner: "group", name: "app", dir: "/r" },
        {
          token: async () => "glpat-disposable-test-key",
          apiBaseUrl: "https://gitlab.example.com/api/v4",
          onSignInRejected: vi.fn(),
          // The source branch is matched by name alone, a fork's included.
          fetch: answering((query) =>
            open()
              .filter(
                (item) =>
                  query.get("source_branch") === item.branch &&
                  (!query.has("target_branch") || query.get("target_branch") === item.base),
              )
              .slice(0, Number(query.get("per_page") ?? 20))
              .map((item) => ({
                iid: item.number,
                project_id: 7,
                source_project_id: item.from === "fork" ? 8 : 7,
                source_branch: item.branch,
                target_branch: item.base,
                title: "fix: the meter",
                description: "Why",
                state: "opened",
                sha: HEAD,
              })),
          ),
        },
      ),
  },
  {
    name: "Bitbucket Cloud",
    others: [OTHER_BRANCH, FORK_BRANCH],
    make: async (open) =>
      new BitbucketForge(
        { kind: "bitbucket", host: "bitbucket.org", owner: "team", name: "app", dir: "" },
        {
          token: async () => "disposable-test-key",
          apiBaseUrl: "https://api.bitbucket.org/2.0",
          // `q` joins its conditions with AND; a quote inside a name is escaped.
          fetch: answering((query) => {
            const asked = new Map(
              [...(query.get("q") ?? "").matchAll(/(\w+)\.branch\.name="((?:\\.|[^"\\])*)"/g)].map(
                ([, field, name]) => [field, (name ?? "").replace(/\\(.)/g, "$1")],
              ),
            );
            return {
              values: open()
                .filter(
                  (item) =>
                    (!asked.has("source") || asked.get("source") === item.branch) &&
                    (!asked.has("destination") || asked.get("destination") === item.base),
                )
                .slice(0, Number(query.get("pagelen") ?? 10))
                .map((item) => ({
                  id: item.number,
                  title: "fix: the meter",
                  description: "Why",
                  state: "OPEN",
                  source: {
                    branch: { name: item.branch },
                    commit: { hash: HEAD },
                    repository: { full_name: item.from === "fork" ? "someone/app" : "team/app" },
                  },
                  destination: { branch: { name: item.base }, commit: { hash: "1a2b3c4d5e6f" } },
                })),
            };
          }),
        },
      ),
  },
  {
    name: "Bitbucket Data Center",
    others: [OTHER_BRANCH, TO_PARENT],
    make: async (open) => {
      const here = { slug: "app", project: { key: "PRJ" } };
      const parent = { slug: "app", project: { key: "PARENT" } };
      return new DataCenterForge(
        {
          kind: "bitbucket",
          host: "bitbucket.example.com",
          owner: "scm/prj",
          name: "app",
          dir: "",
        },
        {
          token: async () => "disposable-test-key",
          serverUrl: "https://bitbucket.example.com",
          // The list is every request going out of this repository from the ref, wherever it goes.
          fetch: answering((query) => ({
            values: open()
              .filter((item) => query.get("at") === `refs/heads/${item.branch}`)
              .slice(0, Number(query.get("limit") ?? 25))
              .map((item) => ({
                id: item.number,
                version: 1,
                title: "fix: the meter",
                description: "Why",
                state: "OPEN",
                fromRef: {
                  id: `refs/heads/${item.branch}`,
                  displayId: item.branch,
                  latestCommit: HEAD,
                  repository: here,
                },
                toRef: {
                  id: `refs/heads/${item.base}`,
                  displayId: item.base,
                  repository: item.from === "here-out" ? parent : here,
                },
                reviewers: [],
              })),
          })),
        },
      );
    },
  },
];

describe("a lookup of a branch's open request by head and base (#354)", () => {
  for (const host of HOSTS)
    it(`answers only the one named on ${host.name}, whatever else is open`, async () => {
      let open: Open[] = [];
      const forge = await host.make(() => open);
      const wrong: string[] = [];
      const cases = lists([ONTO_MAIN, ONTO_STAGING, ONTO_RELEASE, ...host.others]);
      expect(cases).toHaveLength(86);
      for (open of cases) {
        const own = open.filter((item) => item.branch === BRANCH && item.from === "here");
        const first = own[0]?.number;
        const check = (asked: string, answered: number | undefined, expected?: number) => {
          if (answered !== expected)
            wrong.push(
              `${open.map((item) => `#${item.number}`).join(" ") || "none"} open, asked ${asked}: ${answered}, not ${expected}`,
            );
        };
        for (const { base, number } of [ONTO_MAIN, ONTO_STAGING, ONTO_RELEASE]) {
          const held = own.some((item) => item.number === number);
          const onto = await forge.changeFor(BRANCH, { base });
          check(base, onto?.number, held ? number : undefined);
          // A known request is answered while it is open, else whichever the host has.
          const known = await forge.changeFor(BRANCH, { number });
          check(`#${number}`, known?.number, held ? number : first);
        }
        check("develop", (await forge.changeFor(BRANCH, { base: "develop" }))?.number);
        check("the branch alone", (await forge.changeFor(BRANCH))?.number, first);
      }
      expect(wrong).toEqual([]);
    });
});
