import {
  AUTOMATION_UNREADABLE,
  type AutomationList,
  type AutomationRule,
  automationRuleSchema,
} from "@shared/automation";
import type { InvokeResponse } from "@shared/ipc";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { inLanguage } from "../../src/shared/i18n/current";
import * as m from "../../src/shared/i18n/messages.generated";
import { fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

// Settings → Automation said a rule's state (Running, Paused, Draft, Done)
// and "Your automations cannot be read right now." in English whatever the
// app's language; both read in the app's language (docs/i18n.md, "The
// catalog"). Arabic, the one right-to-left catalog language, is the language
// read here.
// Fixture: the four rules the phone check's stand-in computer keeps
// (tests/helpers/phoneSettings.ts), one in each state, parsed by the
// published schema, in the list the core answers once a read fails: the
// rules as last read, marked unreadable with the core's own reason.
const LANGUAGE = "ar";
const NOW = Date.now();
const HOUR = 3_600_000;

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
    id: "rule_morning",
    name: "Morning summary",
    state: "enabled",
    spec: { kind: "daily", hour: 8, minute: 0, timeZone: "America/Los_Angeles" },
    prompt: "Summarize what changed in the project since yesterday. It is {{scheduled time}}.",
    nextFire: NOW + 20 * HOUR,
  }),
  rule({
    id: "rule_weekly",
    name: "Check for outdated packages",
    state: "paused",
    spec: { kind: "weekly", days: [1], hour: 9, minute: 30, timeZone: "America/Los_Angeles" },
    prompt: "List the packages with a newer version and what each update changes.",
  }),
  rule({
    id: "rule_draft",
    name: "Friday wrap-up",
    state: "draft",
    spec: { kind: "weekly", days: [5], hour: 16, minute: 0, timeZone: "America/Los_Angeles" },
    prompt: "Write a short summary of this week's finished tasks.",
  }),
  rule({
    id: "rule_once",
    name: "Release notes reminder",
    state: "completed",
    spec: { kind: "once", at: NOW - HOUR },
    prompt: "Remind me to send the release notes. It is {{scheduled time}}.",
    lastFired: NOW - HOUR,
  }),
];

const UNREADABLE: AutomationList = {
  state: "unavailable",
  reason: AUTOMATION_UNREADABLE,
  rules: RULES,
};

const say = (words: () => string) => inLanguage(LANGUAGE, words);

test("Settings → Automation says each rule's state and that the rules cannot be read in the app's language", async () => {
  await openSize();
  const home = freshHome();
  const prefs = home["inf:shell:preferences"] as InvokeResponse<"inf:shell:preferences">;
  const bridge = fakeBridge({
    ...home,
    "inf:shell:preferences": {
      ...prefs,
      appearance: { ...prefs.appearance, language: LANGUAGE },
    },
    "inf:automation:list": UNREADABLE,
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
  const panel = page.getByRole("tabpanel").first();
  await expect.element(panel).toHaveTextContent(say(m.settingsAutomationUnreadable));

  // A row with no next run says its state at its end.
  const rowText = (id: string) =>
    (document.querySelector(`[data-automation-row="${id}"]`) as HTMLElement | null)?.innerText;
  expect(rowText("rule_weekly")).toContain(say(m.automationStatePaused));
  expect(rowText("rule_draft")).toContain(say(m.automationStateDraft));
  expect(rowText("rule_once")).toContain(say(m.automationStateCompleted));

  // A running rule's sheet says it runs.
  await userEvent.click(page.getByText("Morning summary", { exact: true }));
  await expect
    .poll(
      () => (document.querySelector("[data-automation-state]") as HTMLElement | null)?.innerText,
    )
    .toContain(say(m.automationStateEnabled));

  const shown = (panel.element() as HTMLElement).innerText;
  for (const english of [AUTOMATION_UNREADABLE, "Running", "Paused", "Draft", "Done"])
    expect(shown).not.toMatch(new RegExp(`\\b${english}\\b`));
  expect([...new Set(bridge.unanswered)]).toEqual([]);
});
