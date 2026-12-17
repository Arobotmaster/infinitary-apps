import type { RequiredAction } from "@shared/requiredActions";
import { describe, expect, it } from "vitest";
import {
  decodeContext,
  drained,
  fakeClockEachTest,
  setup,
} from "../../../tests/helpers/firstmateHarness";
import { seedTask } from "../tasks/seedTask";

fakeClockEachTest();

async function closeFixture({ agent, supervisor, db }: ReturnType<typeof setup>): Promise<void> {
  await Promise.all([agent.dispose(), supervisor.disposeAll()]);
  db.close();
}

/** The step issue #1353's reporter met: publishing a release only they could publish. */
const PUBLISH: RequiredAction = {
  id: "publish-release",
  target: "the project's GitHub releases",
  title: "Publish the 2.4.0 release on GitHub",
  consequence: "Nobody can download 2.4.0.",
  whyOnlyYou: "Only a maintainer can publish a release.",
  instructions: ["Open the 2.4.0 draft release.", "Press Publish release."],
  criterion: "The 2.4.0 release is published.",
  prerequisites: [],
  completion: { kind: "manual", label: "I published it" },
};

function stepCard(f: ReturnType<typeof setup>) {
  seedTask(f.tasks, { id: "plan-source", title: "Ship 2.4.0", status: "completed" });
  f.tasks.delivery.declareRequiredActions(
    "plan-source",
    { cardId: "card-plan", offerId: "offer-plan", actions: [PUBLISH] },
    true,
  );
  const step = f.tasks.listOpen().find((task) => task.delivery?.captainAction);
  if (!step) throw new Error("The step filed no task");
  f.supervisor.cards.presentRequiredAction(step.id);
  const card = f.supervisor.cards.snapshot().find((entry) => entry.taskId === step.id);
  if (!card) throw new Error("The step put up no card");
  return { step, card };
}

// Issue #1353: a step's thread established that a workflow had to succeed
// first, and the card kept its first words and its confirm button, because
// nothing told the first mate to record that wait or name it on the card.
describe("a wait a step's thread reveals", () => {
  it("is what the first mate is told to record and name when the captain replies under the step", async () => {
    const f = setup();
    const { step, card } = stepCard(f);
    f.supervisor.cardActions.replyToCard(
      card.id,
      "Can I publish this yet? The release workflow has to succeed first.",
    );
    await drained(f.session, 1);
    const about = decodeContext(f.session.prompts[0] as string).about;
    expect(about).toContain(`required captain action task_id ${step.id}`);
    expect(about).toContain(
      "When its thread shows the step must wait for something first, record that wait this turn",
    );
    expect(about).toContain("link_tasks blocks from the task that does or watches that work");
    expect(about).toContain("update_task hold with on_event");
    // A run event never hears a run already going or a re-run (lookForRuns'
    // cursor starts at its first look), so such a wait goes through a link.
    expect(about).toContain(
      "for a run not yet started; a run already going or to be re-run takes the link from a crew task watching it",
    );
    expect(about).toContain("name it in the step's words with update_task revise_required_action");
    await closeFixture(f);
  });

  it("is named in the refusal a first mate's revision of the step's card meets", async () => {
    const f = setup();
    const { step, card } = stepCard(f);
    expect(() =>
      f.supervisor.cards.addFirstmateCard({
        id: card.id,
        taskId: step.id,
        title: "Publish once the release workflow succeeds",
        body: "<p>Waiting for the release workflow.</p>",
        actions: [{ id: "defer", label: "Not now", default: true }],
      } as never),
    ).toThrow(
      "To change the step's words, such as naming a wait its thread revealed, use update_task revise_required_action; record that wait itself with link_tasks blocks from the task that does or watches the work, or update_task hold with on_event for an outside event still to come.",
    );
    await closeFixture(f);
  });
});
