import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { hostEnv } from "../src/core/hostEnv";
import { loadYamlFile } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

// Alpha.211's container package checks failed before installing anything:
// Docker Hub refused every hosted runner's pull during a Docker outage, in
// four regions of two clouds within a minute. The check now takes its system's
// image from another registry that serves the same image
// (.github/actions/linux-check-image/pull.sh).

const PULL = ".github/actions/linux-check-image/pull.sh";

// The first refusal alpha.211's openSUSE Tumbleweed check met.
const REFUSAL =
  'docker: Error response from daemon: Head "https://registry-1.docker.io/v2/opensuse/tumbleweed/manifests/latest": unauthorized: incorrect username or password';

// Each source served the same digest as Docker Hub when this was written,
// checked against each registry's manifest, so a new image needs its own
// sources checked before it joins the matrix.
const SOURCES: Record<string, string[]> = {
  "ubuntu:24.04": [
    "ubuntu:24.04",
    "public.ecr.aws/docker/library/ubuntu:24.04",
    "mirror.gcr.io/library/ubuntu:24.04",
  ],
  "ubuntu:26.04": [
    "ubuntu:26.04",
    "public.ecr.aws/docker/library/ubuntu:26.04",
    "mirror.gcr.io/library/ubuntu:26.04",
  ],
  "fedora:latest": [
    "fedora:latest",
    "public.ecr.aws/docker/library/fedora:latest",
    "mirror.gcr.io/library/fedora:latest",
  ],
  "archlinux:latest": [
    "archlinux:latest",
    "public.ecr.aws/docker/library/archlinux:latest",
    "mirror.gcr.io/library/archlinux:latest",
  ],
  "opensuse/tumbleweed:latest": [
    "opensuse/tumbleweed:latest",
    "mirror.gcr.io/opensuse/tumbleweed:latest",
  ],
  "opensuse/leap:16.0": ["opensuse/leap:16.0", "mirror.gcr.io/opensuse/leap:16.0"],
  "menci/archlinuxarm:latest": [
    "menci/archlinuxarm:latest",
    "ghcr.io/menci/archlinuxarm:latest",
    "mirror.gcr.io/menci/archlinuxarm:latest",
  ],
};

type Matrix = { strategy: { matrix: { include: Array<{ image?: string }> } } };
const { jobs } = loadYamlFile(".github/workflows/linux-packages.yml") as {
  jobs: { check: Matrix; "check-arm64": Matrix };
};
const images = [
  ...new Set(
    [jobs.check, jobs["check-arm64"]].flatMap((job) =>
      job.strategy.matrix.include.flatMap((entry) => (entry.image ? [entry.image] : [])),
    ),
  ),
];

// A stand-in docker that notes each call and serves a pull only of a name in
// SERVED, or of any name from the SERVED_FROM-th pull on, as a runner whose
// network came back would; it refuses a Docker Hub name as alpha.211's
// runners were refused. A stand-in sleep notes its pause and returns at once.
function pull(image: string, env: { SERVED?: string; SERVED_FROM?: string; WAIT: string }) {
  const root = scratchDir("inf-linux-check-image-");
  const calls = join(root, "calls");
  writeFileSync(
    join(root, "docker"),
    [
      "#!/bin/bash",
      'echo "$*" >> "$DOCKER_CALLS"',
      '[[ "$1" == pull ]] || exit 0',
      'for served in $SERVED; do [[ "$2" == "$served" ]] && exit 0; done',
      'pulls="$(grep -c "^pull " "$DOCKER_CALLS")"',
      '[[ -n "$SERVED_FROM" ]] && ((pulls >= SERVED_FROM)) && exit 0',
      '[[ "$2" == *.*/* ]] || echo "$REFUSAL" >&2',
      "exit 1",
    ].join("\n"),
    { mode: 0o755 },
  );
  writeFileSync(join(root, "sleep"), '#!/bin/bash\necho "sleep $*" >> "$DOCKER_CALLS"\n', {
    mode: 0o755,
  });
  const result = spawnSync("bash", [PULL, image], {
    encoding: "utf8",
    env: {
      ...hostEnv(),
      PATH: `${root}:${hostEnv().PATH}`,
      DOCKER_CALLS: calls,
      REFUSAL,
      SERVED: env.SERVED ?? "",
      SERVED_FROM: env.SERVED_FROM ?? "",
      IMAGE_PULL_WAIT: env.WAIT,
    },
    timeout: 4000,
  });
  expect(result.error).toBeUndefined();
  const made = existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : [];
  return { status: result.status, stdout: result.stdout, calls: made };
}

it.for(images)("tries each registry that serves %s, Docker Hub first", (image) => {
  expect(Object.keys(SOURCES)).toContain(image);
  const { status, calls } = pull(image, { WAIT: "0" });
  expect(calls).toEqual(SOURCES[image]?.map((source) => `pull ${source}`));
  expect(status).toBe(1);
});

it("runs the check in another registry's copy, named as on Docker Hub, when Docker Hub refuses", () => {
  const { status, stdout, calls } = pull("ubuntu:26.04", {
    SERVED: "public.ecr.aws/docker/library/ubuntu:26.04",
    WAIT: "0",
  });
  expect(calls).toEqual([
    "pull ubuntu:26.04",
    "pull public.ecr.aws/docker/library/ubuntu:26.04",
    "tag public.ecr.aws/docker/library/ubuntu:26.04 ubuntu:26.04",
  ]);
  expect(stdout).toContain("pull.sh: ubuntu:26.04 from public.ecr.aws/docker/library/ubuntu:26.04");
  expect(status).toBe(0);
});

it("asks no other registry when Docker Hub serves the image", () => {
  const { status, calls } = pull("opensuse/leap:16.0", { SERVED: "opensuse/leap:16.0", WAIT: "0" });
  expect(calls).toEqual(["pull opensuse/leap:16.0"]);
  expect(status).toBe(0);
});

it("tries every source again while the wait lasts, as for a runner whose network comes back", () => {
  const { status, calls } = pull("opensuse/tumbleweed:latest", { SERVED_FROM: "3", WAIT: "600" });
  expect(calls).toEqual([
    "pull opensuse/tumbleweed:latest",
    "pull mirror.gcr.io/opensuse/tumbleweed:latest",
    "sleep 30",
    "pull opensuse/tumbleweed:latest",
  ]);
  expect(status).toBe(0);
});
