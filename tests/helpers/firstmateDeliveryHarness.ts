import { ANSWER_MISSING_OPENING } from "../../src/core/orchestrator/captainWakes";
import { type setup, tick } from "./firstmateHarness";

type Fixture = ReturnType<typeof setup>;
export const finish = async (f: Fixture, text = "Noted.") => {
  f.session.emitTurnEnd(text);
  f.session.resolveNextPrompt();
  await tick();
};
export const states = (f: Fixture) => f.tasks.capture.listAsks().map((ask) => ask.delivery);
export const note = (id: string, title: string) => ({
  id,
  title,
  body: "<p>Here is the answer.</p>",
});
export const noticeOf = (f: Fixture) =>
  f.supervisor.cards.snapshot().find((card) => card.id.startsWith("card-ask-"));
export const retries = (f: Fixture) =>
  f.session.prompts.filter((prompt) => prompt.includes(ANSWER_MISSING_OPENING));
