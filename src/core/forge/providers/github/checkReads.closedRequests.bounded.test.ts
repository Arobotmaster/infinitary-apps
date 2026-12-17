import { describe, expect, it } from "vitest";
import { GitHubChecks } from "./checkReads";

// Bounded check of which checks a branch's own reading counts beside the pull
// requests at its version (INF-11140). The rule, written from the task's goal
// before the code: a branch read with no pull request number never counts a
// check that a closed, unmerged pull request's run made at that version, and
// counts every other check exactly as it reads. A run is a closed request's
// when it was started for a pull request (a `pull_request` or
// `pull_request_target` event) and every request from its source branch at
// that version reads closed with no merge; a list GitHub cuts short proves
// nothing, so its runs count.

const HEAD = "7a6132ac59bf042c6f7a77204e9ca0c3d286e62e";
const OWN_BRANCH = "inf/app-change-the-ready-list-takes-another-address-07f0";
const OTHER_BRANCH = "inf/app-change-a-window-out-of-reach-takes-another-15b5";
const REPO = { id: 1464393445, full_name: "octo/meter" };
const PUSH_CHECK = "Branch push · Code checks (Linux)";

type Event = "push" | "pull_request" | "pull_request_target" | "workflow_dispatch";
/** A request from the run's source branch: its state and whether its head is this version. */
type Request = "open" | "merged" | "closed" | "closed-earlier";
type CheckState = "success" | "failure" | "cancelled" | "in_progress";

type Case = {
  event: Event;
  branch: string;
  requests: Request[];
  check: CheckState;
  /** GitHub can omit an open request's link even for a same-repository run. */
  linksOmitted: boolean;
  /** The request list fills GitHub's page of 100, so more may follow. */
  listCut: boolean;
};

/** What the rule says: whether the case's own check counts in the branch's reading. */
function counts(c: Case): boolean {
  if (c.event !== "pull_request" && c.event !== "pull_request_target") return true;
  if (c.listCut) return true;
  const atHead = c.requests.filter((request) => request !== "closed-earlier");
  return atHead.length === 0 || atHead.some((request) => request !== "closed");
}

async function read(c: Case) {
  const pulls = c.requests.map((request, at) => ({
    number: 900 + at,
    state: request === "open" ? "open" : "closed",
    merged_at: request === "merged" ? "2026-12-08T23:27:45Z" : null,
    head: {
      ref: c.branch,
      sha: request === "closed-earlier" ? "6bcdbaa630bb036e9c863a6c2e2460da093e6894" : HEAD,
      repo: REPO,
    },
  }));
  const listed = c.listCut
    ? [
        ...pulls,
        ...Array.from({ length: 100 - pulls.length }, (_, at) => ({
          number: 100 + at,
          state: "closed",
          merged_at: null,
          head: { ref: c.branch, sha: "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c", repo: REPO },
        })),
      ]
    : pulls;
  // GitHub links a run to the open requests at its version, unless it omits them.
  const links =
    c.event === "pull_request" || c.event === "pull_request_target"
      ? pulls.filter(({ state, head }) => state === "open" && head.sha === HEAD && !c.linksOmitted)
      : [];
  const finished = c.check !== "in_progress";
  const workflowRuns = [
    {
      id: 48186681548,
      name: "ci",
      event: c.event,
      status: finished ? "completed" : "in_progress",
      conclusion: finished ? c.check : null,
      check_suite_id: 130266269299,
      workflow_id: 424213310,
      run_number: 4490,
      run_attempt: 1,
      head_sha: HEAD,
      head_branch: c.branch,
      head_repository: REPO,
      pull_requests: links.map(({ number }) => ({ number })),
    },
    {
      id: 48181567354,
      name: "ci",
      event: "push",
      status: "completed",
      conclusion: "success",
      check_suite_id: 130252761814,
      workflow_id: 424213310,
      run_number: 4475,
      run_attempt: 1,
      head_sha: HEAD,
      head_branch: OWN_BRANCH,
      head_repository: REPO,
      pull_requests: [],
    },
  ];
  const checkRuns = [
    {
      id: 147903454459,
      name: "Tests a change reaches (Linux; part 3)",
      status: finished ? "completed" : "in_progress",
      conclusion: finished ? c.check : null,
      check_suite: { id: 130266269299 },
      app: { slug: "github-actions" },
      pull_requests: links.map(({ number }) => ({ number })),
    },
    {
      id: 147885601210,
      name: PUSH_CHECK,
      status: "completed",
      conclusion: "success",
      check_suite: { id: 130252761814 },
      app: { slug: "github-actions" },
      pull_requests: [],
    },
  ];
  const checks = new GitHubChecks({
    place: "GitHub",
    repoPath: "/repos/octo/meter",
    source: "octo/meter",
    read: async (path: string) => {
      if (path.includes("/actions/runs?"))
        return { total_count: workflowRuns.length, workflow_runs: workflowRuns };
      if (path.includes(`/pulls?head=${encodeURIComponent(`octo:${c.branch}`)}&state=all`))
        return listed;
      throw new Error(`unexpected read ${path}`);
    },
    pages: async <T>(path: string, itemsOf: (page: unknown) => T[]) => ({
      items: path.endsWith("/check-runs")
        ? itemsOf({ check_runs: checkRuns })
        : itemsOf({ statuses: [] }),
      complete: true,
    }),
  } as ConstructorParameters<typeof GitHubChecks>[0]);
  return checks.read({ url: null, branch: OWN_BRANCH, headSha: HEAD });
}

function* sequences<T>(choices: readonly T[], length: number): Generator<T[]> {
  if (length === 0) {
    yield [];
    return;
  }
  for (const rest of sequences(choices, length - 1))
    for (const choice of choices) yield [...rest, choice];
}

const EVENTS: Event[] = ["push", "pull_request", "pull_request_target", "workflow_dispatch"];
const REQUESTS: Request[] = ["open", "merged", "closed", "closed-earlier"];
const CHECKS: CheckState[] = ["success", "failure", "cancelled", "in_progress"];

describe("a branch's own checks beside the pull requests at its version (bounded)", () => {
  it("every case of up to 2 requests from the run's source, each event and check state", async () => {
    let cases = 0;
    for (const event of EVENTS)
      for (const branch of [OWN_BRANCH, OTHER_BRANCH])
        for (let length = 0; length <= 2; length++)
          for (const requests of sequences(REQUESTS, length))
            for (const check of CHECKS)
              for (const linksOmitted of [false, true])
                for (const listCut of [false, true]) {
                  const c: Case = { event, branch, requests, check, linksOmitted, listCut };
                  const facts = await read(c);
                  const got = {
                    complete: facts.complete,
                    push: facts.items.some((item) => item.name === PUSH_CHECK),
                    own: facts.items.filter((item) => item.name !== PUSH_CHECK).length,
                  };
                  // A run still going reads twice: its check and the run itself, both pending.
                  const own = counts(c) ? (check === "in_progress" ? 2 : 1) : 0;
                  const want = { complete: true, push: true, own };
                  if (got.complete !== want.complete || got.push !== want.push || got.own !== own)
                    expect({ c, ...got }).toEqual({ c, ...want });
                  cases++;
                }
    expect(cases).toBe(4 * 2 * (1 + 4 + 16) * 4 * 2 * 2);
  });
});
