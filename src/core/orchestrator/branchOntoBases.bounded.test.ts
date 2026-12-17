import { tmpdir } from "node:os";
import type { StagedChangePresentation } from "@shared/changePresentation";
import type { HostedPresentationDestination } from "@shared/presentationDestination";
import { describe, expect, it } from "vitest";
import { insertTask, setup } from "../../../tests/helpers/prCiHarness";
import { RequestsHost } from "../../../tests/helpers/requestsHost";
import { original, storyFixture } from "../../../tests/helpers/savedStory";
import { seedProject } from "../workspace/seedProject";

// Bounded check of outside issue #354's second half: offering a branch onto a base writes only to
// the branch's request onto that base, and opens one when there is none, so each open request
// keeps the story last published on it. The report found a branch offered onto a second base had
// its first request's description rewritten and no second one opened.
//
// Every sequence of three steps below runs on the real change delivery (`prepare_change`,
// `open_change` and `check_change`), against a stand-in that holds every request a branch has.
// What each request must carry is worked out from the rule after every step, never from the code.

const DESTINATION = storyFixture().destination as HostedPresentationDestination;

type Step = { onto?: string; fresh: boolean } | "read";
const STEPS: Step[] = [
  ...["main", "staging", undefined].flatMap((onto) =>
    // A new story each time, or the newest one offered again as it is.
    [true, false].map((fresh) => ({ ...(onto ? { onto } : {}), fresh })),
  ),
  "read",
];
const words = (step: Step) =>
  step === "read"
    ? "read"
    : `${step.fresh ? "a new story" : "the same story"} onto ${step.onto ?? "no base"}`;

const staged = (said: string): StagedChangePresentation => {
  const { taskId: _task, revision: _revision, destination: _to, ...story } = storyFixture();
  return { ...story, whatChanged: [said] } as StagedChangePresentation;
};

describe("a branch offered onto several bases keeps one request and story for each (#354)", () => {
  // One test for each first two steps, so a loaded computer's run of one stays short.
  it.each(
    STEPS.flatMap((first) =>
      STEPS.map((second) => [words(first), words(second), first, second] as const),
    ),
  )(
    "in every sequence of three steps that starts with %s, then %s",
    async (_first, _second, first, second) => {
      const at = setup({ forge: new RequestsHost(original, DESTINATION) });
      const host = at.forge as RequestsHost;
      at.readHead.mockResolvedValue(original);
      const dir = tmpdir();
      const repo = seedProject(at.db, {
        id: "meter",
        name: "meter",
        path: dir,
        delivery: "direct-pr",
      });
      const wrong: string[] = [];
      let ran = 0;
      for (const third of STEPS) {
        ran += 1;
        const id = `task${String(ran).padStart(4, "0")}`;
        const branch = `inf/offer-${ran}`;
        insertTask(at.tasks, { id, branch, repoId: repo.id, repoDir: dir, worktreeDir: undefined });
        const prepare = async (said: string) => {
          const { revision, said: answer } = await at.service.publication.prepareStory(
            id,
            staged(said),
          );
          if (revision === undefined) throw new Error(answer);
          return revision;
        };
        let newest = "Wording 0";
        let revision = await prepare(newest);
        // The rule's own account: what each base's request must carry, and the one now current.
        const carried = new Map<string, string>();
        const numbers = new Map<string, number>();
        let current: string | undefined;
        const steps = [first, second, third];
        for (const [index, step] of steps.entries()) {
          let answer: string;
          const before = new Map(host.requests.map(({ number, body }) => [number, body]));
          if (step === "read") answer = (await at.service.checks.run(id, "crewmate")).text;
          else {
            if (step.fresh) {
              newest = `Wording ${index + 1}`;
              revision = await prepare(newest);
            }
            answer = await at.service.publication.open(id, {
              title: "fix: ship it",
              presentation: revision,
              ...(step.onto ? { base: step.onto } : {}),
            });
            // No base named: the request the task already has, or a first one onto the default.
            current = step.onto ?? current ?? "main";
            carried.set(current, newest);
          }
          const open = host.requests.filter((item) => item.branch === branch);
          for (const { base, number } of open) if (!numbers.has(base)) numbers.set(base, number);
          const held = open.map(({ base, number, body, state }) => ({
            onto: base,
            number,
            state,
            carries: (body.match(/Wording \d/g) ?? []).join(" and "),
          }));
          const expected = [...carried].map(([onto, story]) => ({
            onto,
            number: numbers.get(onto),
            state: "open",
            carries: story,
          }));
          const rewritten = open
            .filter(({ base }) => step === "read" || base !== current)
            .filter(({ number, body }) => before.get(number) !== body)
            .map(({ number }) => number);
          const named = at.tasks.get(id)?.delivery?.prBase;
          if (
            JSON.stringify(held.sort((a, b) => a.onto.localeCompare(b.onto))) !==
              JSON.stringify(expected.sort((a, b) => a.onto.localeCompare(b.onto))) ||
            rewritten.length > 0 ||
            named !== current
          )
            wrong.push(
              `${steps
                .slice(0, index + 1)
                .map(words)
                .join(
                  ", then ",
                )}: holds ${JSON.stringify(held)} with ${named} current and #${rewritten} rewritten, not ${JSON.stringify(expected)} with ${current}. ${answer}`,
            );
        }
      }
      expect(ran).toBe(7);
      expect(wrong).toEqual([]);
    },
  );
});
