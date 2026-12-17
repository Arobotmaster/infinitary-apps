/**
 * Each forge's ordinary adds and changes inside a repository or project,
 * read from a REST call: the only calls a forge's scope declares screenable
 * (`IntegrationScope.screen`, docs/integrations.md "Inside a job you
 * allowed").
 */

/** A forge's REST dialect, read from the first segment of the call's path. */
type Dialect = "github" | "gitlab" | "bitbucket" | "bitbucket-data-center";

const DIALECT_ROOT: Record<string, Dialect> = {
  repos: "github",
  projects: "gitlab",
  repositories: "bitbucket",
  rest: "bitbucket-data-center",
};

/** The forge dialect a call's whole path speaks, by its first segment. */
export function dialectOf(path: string): Dialect | undefined {
  const root = path.split("/").find((part) => part !== "");
  return root ? DIALECT_ROOT[root] : undefined;
}

/**
 * One ordinary add or change inside a project: the method and the route
 * after the project, where `*` is one id segment and a trailing `**` any
 * number; `body` checks the typed input where the route alone cannot tell an
 * add or change from a removal.
 */
type Route = { method: string; route: string; body?: (body: unknown) => boolean };

/**
 * The fields of a GitLab commit that only adds a commit on a branch: any
 * other field, such as `force` (which rewrites the branch's history) or
 * `start_project`, is a mode this list does not know, and asks.
 */
const COMMIT_FIELDS = new Set([
  "branch",
  "commit_message",
  "actions",
  "author_email",
  "author_name",
  "start_branch",
  "start_sha",
  "stats",
]);
/** The fields of one commit action that creates or updates a file. */
const ACTION_FIELDS = new Set([
  "action",
  "file_path",
  "content",
  "encoding",
  "last_commit_id",
  "execute_filemode",
]);

/**
 * A GitLab commit that only creates or updates files on its branch: a
 * `delete` or `move` action removes one, and an unknown field may rewrite
 * history, so either asks.
 */
const ADDS_FILES = (body: unknown) => {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return false;
  if (!Object.keys(body).every((key) => COMMIT_FIELDS.has(key))) return false;
  const actions = (body as { actions?: unknown }).actions;
  return (
    Array.isArray(actions) &&
    actions.length > 0 &&
    actions.every(
      (each) =>
        typeof each === "object" &&
        each !== null &&
        Object.keys(each).every((key) => ACTION_FIELDS.has(key)) &&
        ["create", "update"].includes((each as { action?: unknown }).action as string),
    )
  );
};

/**
 * Each forge's ordinary adds and changes, the only calls a model may place in
 * a job: files and branches, issues, pull and merge requests, their comments
 * and labels, milestones and a fork. Every other route, a child operation of
 * one of these (a merge, a review, a lock) and anything this list does not
 * know, asks the captain.
 */
const ORDINARY: Record<Dialect, readonly Route[]> = {
  github: [
    { method: "POST", route: "issues" },
    { method: "PATCH", route: "issues/*" },
    { method: "POST", route: "issues/*/comments" },
    { method: "PATCH", route: "issues/comments/*" },
    { method: "POST", route: "issues/*/labels" },
    { method: "POST", route: "pulls" },
    { method: "PATCH", route: "pulls/*" },
    { method: "POST", route: "pulls/*/comments" },
    { method: "PATCH", route: "pulls/comments/*" },
    { method: "PUT", route: "contents/**" },
    { method: "POST", route: "git/refs" },
    { method: "POST", route: "forks" },
    { method: "POST", route: "labels" },
    { method: "POST", route: "milestones" },
  ],
  gitlab: [
    { method: "POST", route: "issues" },
    { method: "PUT", route: "issues/*" },
    { method: "POST", route: "issues/*/notes" },
    { method: "POST", route: "merge_requests" },
    { method: "PUT", route: "merge_requests/*" },
    { method: "POST", route: "merge_requests/*/notes" },
    { method: "POST", route: "repository/branches" },
    { method: "POST", route: "repository/commits", body: ADDS_FILES },
    { method: "POST", route: "fork" },
    { method: "POST", route: "labels" },
  ],
  bitbucket: [
    { method: "POST", route: "pullrequests" },
    { method: "PUT", route: "pullrequests/*" },
    { method: "POST", route: "pullrequests/*/comments" },
    { method: "POST", route: "issues" },
    { method: "PUT", route: "issues/*" },
    { method: "POST", route: "issues/*/comments" },
    { method: "POST", route: "refs/branches" },
    { method: "POST", route: "forks" },
  ],
  "bitbucket-data-center": [
    { method: "POST", route: "pull-requests" },
    { method: "PUT", route: "pull-requests/*" },
    { method: "POST", route: "pull-requests/*/comments" },
    { method: "POST", route: "branches" },
  ],
};

function matches(route: string, parts: readonly string[]): boolean {
  const want = route.split("/");
  for (const [index, segment] of want.entries()) {
    if (segment === "**") return parts.length > index;
    const part = parts[index];
    if (part === undefined || (segment !== "*" && segment !== part)) return false;
  }
  return parts.length === want.length;
}

/** The call as the gateway sends it: method, the whole path and the JSON body text. */
export type ScreenedCall = { method?: unknown; path?: unknown; body?: unknown };

/**
 * Whether a call inside a project is an ordinary add or change by its forge,
 * method, route and, where needed, typed body. The route is read exactly as
 * the gateway sends it: a path with an escape (`%`) outside a GitLab
 * project's id, a query, or a body a route needs that is not JSON is never
 * screened, so no spelling of a merge or a setting can pass as one of these.
 */
export function ordinaryChange(call: ScreenedCall, inside: string): boolean {
  const { method, path, body } = call;
  if (typeof method !== "string" || typeof path !== "string") return false;
  if (/[?#\\]/.test(path)) return false;
  const whole = path.split("/").filter((part) => part !== "");
  const dialect = dialectOf(path);
  if (!dialect) return false;
  // Only a GitLab project's id may be escaped, as its encoded path; forgeScope reads that one segment.
  if (whole.some((part, index) => part.includes("%") && !(dialect === "gitlab" && index === 1)))
    return false;
  // Bitbucket Data Center serves other APIs under the same project path; only its core API is known here.
  if (dialect === "bitbucket-data-center" && whole[1] !== "api") return false;
  const parts = inside.split("/").filter((part) => part !== "");
  const route = ORDINARY[dialect].find(
    (each) => each.method === method && matches(each.route, parts),
  );
  if (!route) return false;
  if (!route.body) return true;
  if (typeof body !== "string") return false;
  try {
    return route.body(JSON.parse(body));
  } catch {
    return false;
  }
}
