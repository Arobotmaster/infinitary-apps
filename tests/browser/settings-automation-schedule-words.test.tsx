import { type AutomationRule, automationRuleSchema, SCHEDULE_DETAILS } from "@shared/automation";
import type { InvokeResponse } from "@shared/ipc";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { inLanguage } from "../../src/shared/i18n/current";
import * as m from "../../src/shared/i18n/messages.generated";
import { fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

// Settings → Automation said a rule's schedule ("Mondays at 9:30 AM",
// "Every 2 hours", "When something happens in an integration not connected
// now") and the prompt's insert chips (Scheduled time, Time zone, Missed
// runs, Events) in English whatever the app's language; they read in the
// app's language. Arabic, the one right-to-left catalog language, is the
// language read here.
// Fixture: three paused rules, one weekly, one every two hours and one
// listening to an integration not connected now, parsed by the published
// schema, as the core lists them.
const LANGUAGE = "ar";

const rule = (
  fields: Partial<AutomationRule> &
    Pick<AutomationRule, "id" | "name" | "state" | "spec" | "prompt">,
) =>
  automationRuleSchema.parse({
    revision: 1,
    nextFire: null,
    lastFired: null,
    captainRequested: true,
    ...fields,
  });

const RULES = [
  rule({
    id: "rule_weekly",
    name: "Check for outdated packages",
    state: "paused",
    spec: { kind: "weekly", days: [1], hour: 9, minute: 30, timeZone: "America/Los_Angeles" },
    prompt: "List the packages with a newer version. It is {{scheduled time}}.",
  }),
  rule({
    id: "rule_every",
    name: "Inbox sweep",
    state: "paused",
    spec: { kind: "every", minutes: 120 },
    prompt: "Sweep the inbox.",
  }),
  rule({
    id: "rule_event",
    name: "Triage new issues",
    state: "paused",
    spec: { kind: "event", integration: "github-old", event: "issue_opened" },
    prompt: "Triage these: {{events}}",
  }),
];

const say = <T,>(words: () => T) => inLanguage(LANGUAGE, words);
const header = () =>
  (document.querySelector("[data-automation-state]") as HTMLElement | null)?.innerText ?? "";
const chips = () =>
  [...document.querySelectorAll<HTMLElement>("[data-automation-detail-insert]")].map(
    (chip) => chip.innerText,
  );
const chipsFor = (ids: readonly string[]) =>
  say(() => SCHEDULE_DETAILS.filter((one) => ids.includes(one.id)).map((one) => one.label));

test("Settings → Automation says a rule's schedule and the prompt's insert chips in the app's language", async () => {
  await openSize();
  const home = freshHome();
  const prefs = home["inf:shell:preferences"] as InvokeResponse<"inf:shell:preferences">;
  const bridge = fakeBridge({
    ...home,
    "inf:shell:preferences": {
      ...prefs,
      appearance: { ...prefs.appearance, language: LANGUAGE },
    },
    "inf:automation:list": { state: "ready", rules: RULES },
    "inf:automation:history": () => [],
    "inf:automation:preview": () => ({ dates: [] }),
    "inf:automation:notes": () => [],
  });
  await openWindow(bridge);
  await userEvent.click(
    page.getByRole("button", { name: say(m.shellTopBarSettings), exact: true }),
  );
  await userEvent.click(
    page.getByRole("tab", { name: say(m.panelSettingsAutomation), exact: true }),
  );

  await userEvent.click(page.getByText("Check for outdated packages", { exact: true }));
  await expect.poll(header).toContain(say(m.automationDaysMondays));
  expect(header()).not.toContain("Mondays at");
  await expect.poll(chips).toEqual(chipsFor(["time", "zone", "missed"]));
  expect(chips()).not.toContain("Missed runs");

  await userEvent.click(page.getByText("Inbox sweep", { exact: true }));
  await expect.poll(header).toContain(say(() => m.automationWhenEveryHours({ count: 2 })));
  expect(header()).not.toContain("Every 2 hours");

  await userEvent.click(page.getByText("Triage new issues", { exact: true }));
  await expect.poll(header).toContain(say(m.automationWhenEventUnknown));
  expect(header()).not.toContain("When something happens");
  await expect.poll(chips).toEqual(chipsFor(["time", "zone", "events"]));
  expect(chips()).not.toContain("Events");
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
