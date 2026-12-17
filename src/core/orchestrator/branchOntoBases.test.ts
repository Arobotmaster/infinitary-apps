import { tmpdir } from "node:os";
import type { StagedChangePresentation } from "@shared/changePresentation";
import type { HostedPresentationDestination } from "@shared/presentationDestination";
import { describe, expect, it } from "vitest";
import { insertTask, setup } from "../../../tests/helpers/prCiHarness";
import { RequestsHost } from "../../../tests/helpers/requestsHost";
import { original, publishedStory, storyFixture } from "../../../tests/helpers/savedStory";
import { type ForgeChange, ForgeWriteError } from "../forge";
import { seedProject } from "../workspace/seedProject";

// Outside issue #354: a branch that already had a pull request onto main, offered onto staging,
// had that pull request's description rewritten and no second one opened. The sequences of offers
// are in branchOntoBases.bounded.test.ts; these are the states a host, an older save or another
// call can leave between them.

const ID = "ab12cd34";
const BRANCH = `fm/task-${ID}`;
const TITLE = "fix: ship it";
const DESTINATION = storyFixture().destination as HostedPresentationDestination;

function world() {
  const host = new RequestsHost(original, DESTINATION);
  const at = setup({ forge: host });
  at.readHead.mockResolvedValue(original);
  const dir = tmpdir();
  seedProject(at.db, { id: "meter", name: "meter", path: dir, delivery: "direct-pr" });
  insertTask(at.tasks, { id: ID, repoId: "meter", repoDir: dir, worktreeDir: undefined });
  const prepare = async (said: string, squash = said): Promise<number> => {
    const { taskId: _task, revision: _revision, destination: _to, ...story } = storyFixture();
    const prepared = await at.service.publication.prepareStory(ID, {
      ...story,
      whatChanged: [said],
      squash: { subject: TITLE, body: squash },
    } as StagedChangePresentation);
    if (prepared.revision === undefined) throw new Error(prepared.said);
    return prepared.revision;
  };
  const offer = (
    presentation: number,
    base?: string,
    more: { recovery?: { retryOpening: true } } = {},
  ) =>
    at.service.publication.open(ID, {
      title: TITLE,
      presentation,
      ...(base ? { base } : {}),
      ...more,
    });
  const writes = () =>
    host.calls.filter((call) => /^(openChange|updateChangeBody|close) /.test(call));
  /** The commit message a merge of the branch's request onto `base` would carry. */
  const squashFor = async (base: string): Promise<string | undefined> => {
    const change = (await host.changeFor(BRANCH, { base })) as ForgeChange;
    const storied = await at.service.merges.withPublishedStory(ID, host, change);
    return "held" in storied ? storied.held : storied.change.squashMessage;
  };
  return { at, host, prepare, offer, writes, squashFor };
}

/** The branch offered with the same story onto main (#24), then onto staging (#25). */
async function ontoBoth() {
  const here = world();
  await here.offer(await here.prepare("The first words"), "main");
  await here.offer(1, "staging");
  expect(here.host.requests.map(({ number, base }) => [number, base])).toEqual([
    [24, "main"],
    [25, "staging"],
  ]);
  return here;
}

describe("a branch offered onto a second base (#354)", () => {
  it("opens another with its own body where the first was opened by hand, before any story", async () => {
    const { at, host, writes } = world();
    host.hold({ number: 23, branch: BRANCH, base: "main", body: "Lands the fix on main." });

    const said = await at.service.publication.open(ID, {
      title: TITLE,
      body: "Lands the fix on staging.",
      base: "staging",
    });

    expect(said).toContain("Opened pull request #24");
    expect(writes()).toEqual([`openChange ${BRANCH} onto staging`]);
    expect(host.requests.map(({ base, body }) => [base, body])).toEqual([
      ["main", "Lands the fix on main."],
      ["staging", "Lands the fix on staging."],
    ]);
  });

  it("opens another where the first one's story was saved with no base, as older versions did", async () => {
    const { at, host, offer, writes } = world();
    const story = storyFixture();
    const published = publishedStory(story, 23);
    host.hold({ number: 23, branch: BRANCH, base: "main", body: published.region });
    at.tasks.delivery.updateChangePresentation(ID, () => ({
      revisions: [story],
      receipts: [],
      publication: published,
      published,
    }));

    expect(await offer(1, "staging")).toContain("Opened pull request #24");
    expect(writes()).toEqual([`openChange ${BRANCH} onto staging`]);
    expect(host.held(23).body).toBe(published.region);
  });

  it("goes by the base the host shows once it moved the first request onto another", async () => {
    const { host, prepare, offer, writes, squashFor } = world();
    await offer(await prepare("The first words"), "main");
    // A host moves a stacked request onto the next base when the one it was on merges.
    host.held(24).base = "staging";

    expect(await offer(await prepare("The second words"), "main")).toContain(
      "Opened pull request #25",
    );
    await offer(await prepare("The third words"), "staging");

    expect(writes()).toEqual([
      `openChange ${BRANCH} onto main`,
      `openChange ${BRANCH} onto main`,
      "updateChangeBody #24",
    ]);
    expect(await squashFor("staging")).toBe("The third words");
    expect(await squashFor("main")).toBe("The second words");
  });

  it("opens nothing in place of a request onto that base that was closed", async () => {
    const { host, offer, writes } = await ontoBoth();
    host.settle(25, false);
    const before = writes();

    expect(await offer(1, "staging")).toContain("The published pull request is no longer open.");
    expect(writes()).toEqual(before);
  });

  it("leaves the first request's story confirmed when the second opening's outcome is unknown", async () => {
    const { at, host, prepare, offer } = world();
    await offer(await prepare("The first words"), "main");
    const open = host.openChange.bind(host);
    host.openChange = async () => {
      throw new ForgeWriteError("uncertain", "transient", "The connection ended.");
    };
    expect(await offer(1, "staging")).toContain("The connection ended.");
    host.openChange = open;

    // Nothing is sent again unasked; the first request still takes its own next story.
    expect(await offer(1, "staging")).toContain("write remains uncertain");
    await offer(await prepare("The second words"));
    expect(host.held(24).body).toContain("The second words");
    expect(await offer(1, "staging", { recovery: { retryOpening: true } })).toContain(
      "Opened pull request #25",
    );
    expect(host.held(25).body).toContain("The first words");
    expect(at.tasks.get(ID)?.delivery?.prNumber).toBe(25);
  });
});

describe("a task whose branch has two open requests (#354)", () => {
  it("reads its current one merged where the project lives, not the other one still open", async () => {
    const { at, host } = await ontoBoth();
    host.settle(25, true);

    const read = await at.service.checks.run(ID, "crewmate");

    expect(read.merged?.pull.number).toBe(25);
    expect(at.tasks.get(ID)?.delivery?.prNumber).toBe(25);
  });

  it("stays on the one just offered when a reading of the other ends after it", async () => {
    const { at, host, prepare, offer } = world();
    await offer(await prepare("The first words"), "main");
    let answer = () => {};
    const checks = host.checks.bind(host);
    const asked = new Promise<void>((started) => {
      host.checks = async (change: ForgeChange) => {
        started();
        await new Promise<void>((resolve) => {
          answer = resolve;
        });
        return checks(change);
      };
    });
    const reading = at.service.checks.run(ID, "crewmate");
    await asked;
    await offer(1, "staging");
    answer();

    expect((await reading).recorded).toBe(false);
    expect(at.tasks.get(ID)?.delivery?.prNumber).toBe(25);
  });

  it("merges each with the story published on it, after a later push too", async () => {
    const { at, host, prepare, offer, writes, squashFor } = world();
    await offer(await prepare("The first words", "Lands on main"), "main");
    await offer(await prepare("The second words", "Lands on staging"), "staging");
    const opened = writes();
    expect([await squashFor("main"), await squashFor("staging")]).toEqual([
      "Lands on main",
      "Lands on staging",
    ]);
    expect(writes()).toEqual(opened);

    // The words of a story stay when its branch moves; each request is sent its own again.
    host.head = "c".repeat(40);
    at.readHead.mockResolvedValue(host.head);
    expect([await squashFor("main"), await squashFor("staging")]).toEqual([
      "Lands on main",
      "Lands on staging",
    ]);
    expect(writes()).toEqual([...opened, "updateChangeBody #24", "updateChangeBody #25"]);
    expect(host.held(24).body).toContain("The first words");
    expect(host.held(25).body).toContain("The second words");
  });

  it("closes both when the task is discarded", async () => {
    const { at, host } = await ontoBoth();

    const { ok, text } = await at.service.merges.close(ID);

    expect({ ok, text }).toEqual({
      ok: true,
      text: "Closed PR #25, #24 on GitHub. https://github.com/x/y/pull/25",
    });
    expect(host.requests.map(({ state }) => state)).toEqual(["closed", "closed"]);
  });
});
