import { automationRuleSchema } from "@shared/automation";
import { inLanguage } from "@shared/i18n/current";
import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it } from "vitest";
import { automationPage, automationRulePage } from "./phonePages";

const NOW = Date.UTC(2026, 10, 12, 18, 0);
const ZONE = "America/Los_Angeles";

/**
 * The phone's Settings → Automation said each rule's schedule in English
 * ("Every day at 8:00 AM", "Mondays at 9:30 AM", "Once, …") whatever the
 * phone's language; it says it in the phone's language, on the list and on
 * the rule's page (docs/ios.md, "Settings pages in the computer's words").
 * Fixture: one rule of each schedule kind, parsed by the published schema,
 * as the home lists them.
 */
describe("the phone's Automation schedules in Arabic", () => {
  const rule = (id: string, spec: Record<string, unknown>) =>
    automationRuleSchema.parse({
      id,
      name: id,
      state: "paused",
      spec,
      prompt: "Summarize what changed.",
      revision: 1,
      nextFire: null,
      lastFired: null,
      captainRequested: true,
    });
  const rules = [
    rule("daily", { kind: "daily", hour: 8, minute: 0, timeZone: ZONE }),
    rule("weekly", { kind: "weekly", days: [1], hour: 9, minute: 30, timeZone: ZONE }),
    rule("days", { kind: "weekly", days: [1, 3, 5], hour: 16, minute: 0, timeZone: ZONE }),
    rule("hours", { kind: "every", minutes: 120 }),
    rule("once", { kind: "once", at: NOW - 3_600_000 }),
    rule("event", { kind: "event", integration: "github-old", event: "issue_opened" }),
  ];
  const ar = <T>(words: () => T) => inLanguage("ar", words);

  it("says each row's schedule with no English word", () => {
    const page = ar(() => automationPage({ list: { state: "ready", rules }, home: "Studio" }));
    const when = Object.fromEntries(page.rules.map((row) => [row.id, row.when]));
    for (const [id, said] of Object.entries(when)) expect(said, id).not.toMatch(/[A-Za-z]/);
    expect(when.hours).toBe(ar(() => m.automationWhenEveryHours({ count: 2 })));
    expect(when.event).toBe(ar(m.automationWhenEventUnknown));
  });

  it("says the schedule under When on the rule's page", () => {
    const weekly = rules[1];
    if (!weekly) throw new Error("the fixture lists a weekly rule second");
    const page = ar(() =>
      automationRulePage({
        rule: weekly,
        dates: [],
        runs: [],
        projects: [],
        integrations: null,
        home: "Studio",
        now: NOW,
      }),
    );
    const when = page.facts.find((fact) => fact.term === ar(m.settingsAutomationWhen))?.value;
    expect(when).toMatch(new RegExp(`^${ar(m.automationDaysMondays)} `));
    expect(when).not.toMatch(/[A-Za-z]/);
  });
});
