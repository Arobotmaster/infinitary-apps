import { AUTOMATION_UNREADABLE, automationRuleSchema } from "@shared/automation";
import { inLanguage } from "@shared/i18n/current";
import * as m from "@shared/i18n/messages.generated";
import { describe, expect, it } from "vitest";
import { automationPage, automationRulePage } from "./phonePages";

const NOW = Date.UTC(2026, 10, 12, 18, 0);

/**
 * The phone's Settings → Automation said a rule's state and that the rules
 * cannot be read in English whatever the phone's language; both read in the
 * phone's language (docs/ios.md, "Settings pages in the computer's words").
 * Fixture: one rule in each state as the home lists them, parsed by the
 * published schema, in the list the core answers once a read fails: the
 * rules as last read, marked unreadable with the core's own reason.
 */
describe("the phone's Automation page in Arabic", () => {
  const rule = (id: string, state: string, extra: Record<string, unknown> = {}) =>
    automationRuleSchema.parse({
      id,
      name: id,
      state,
      spec: { kind: "weekly", days: [1], hour: 9, minute: 30, timeZone: "America/Los_Angeles" },
      prompt: "List the packages with a newer version and what each update changes.",
      revision: 1,
      nextFire: null,
      lastFired: null,
      captainRequested: true,
      ...extra,
    });
  const running = rule("running", "enabled", { nextFire: NOW + 3_600_000 });
  const rules = [
    running,
    rule("paused", "paused"),
    rule("draft", "draft"),
    rule("done", "completed", { spec: { kind: "once", at: NOW - 3_600_000 }, lastFired: NOW }),
  ];
  const ar = <T>(words: () => T) => inLanguage("ar", words);

  it("says that the rules cannot be read, and each stopped rule's state, in Arabic", () => {
    const page = ar(() =>
      automationPage({
        list: { state: "unavailable", reason: AUTOMATION_UNREADABLE, rules },
        home: "Studio",
      }),
    );
    expect(page.unreadable).toBe(ar(m.settingsAutomationUnreadable));
    expect(page.rules.slice(1).map((row) => row.next.value)).toEqual([
      ar(m.automationStatePaused),
      ar(m.automationStateDraft),
      ar(m.automationStateCompleted),
    ]);
  });

  it("names a running rule's state on its page in Arabic", () => {
    const page = ar(() =>
      automationRulePage({
        rule: running,
        dates: [],
        runs: [],
        projects: [],
        integrations: null,
        home: "Studio",
        now: NOW,
      }),
    );
    expect(page.state).toBe(ar(m.automationStateEnabled));
  });
});
