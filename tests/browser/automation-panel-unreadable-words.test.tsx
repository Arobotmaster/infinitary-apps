import type { PanelAutomationRule, PanelProps } from "@infinitary/contracts";
import { AUTOMATION_UNREADABLE } from "@shared/automation";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import * as m from "../../src/panels/automation/messages.generated";
import AutomationPanel from "../../src/panels/automation/panel";
import panelCss from "../../src/panels/automation/panel.css?raw";
import { panelStylesheet } from "../../src/renderer/src/plugins/frames/frameStylesheet";

// The panel's build reads its stylesheet as text (src/panels/stylesheet.d.ts);
// this page lays it out from the same file, read as text below.
vi.mock("../../src/panels/automation/panel.css", () => ({ default: "" }));

/**
 * The rail's Automation panel said that the rules cannot be read in the
 * core's English reason whatever the window's language; it says it in its
 * frame's language from its own message, and the rules last read stay below.
 *
 * Layer: the panel component in a page, its `automation.list` read answered
 * as the core answers once a read fails: the rules as last read, marked
 * unreadable with the core's own English reason.
 */

const RULES: PanelAutomationRule[] = [
  {
    id: "rule_weekly",
    name: "Check for outdated packages",
    state: "paused",
    spec: { kind: "weekly", days: [1], hour: 9, minute: 30, timeZone: "America/Los_Angeles" },
    prompt: "List the packages with a newer version and what each update changes.",
    revision: 1,
    nextFire: null,
    lastFired: null,
    captainRequested: true,
  },
];

let mounted: { host: HTMLElement; style: HTMLStyleElement; root: Root } | null = null;

afterEach(() => {
  mounted?.root.unmount();
  mounted?.host.remove();
  mounted?.style.remove();
  mounted = null;
  document.documentElement.lang = "en";
});

function mount(lang: string): HTMLElement {
  document.documentElement.lang = lang;
  const style = document.createElement("style");
  style.textContent = `${panelStylesheet()}\n${panelCss}`;
  document.head.append(style);
  const host = document.createElement("div");
  host.style.width = "320px";
  document.body.append(host);
  const root = createRoot(host);
  mounted = { host, style, root };
  const props = {
    id: "automation",
    reads: {
      subscribe: (name: string, ...rest: unknown[]) => {
        const listener = rest.find((each) => typeof each === "function") as (v: unknown) => void;
        if (name === "automation.list")
          queueMicrotask(() =>
            listener({ state: "unavailable", reason: AUTOMATION_UNREADABLE, rules: RULES }),
          );
        if (name === "automation.kept") queueMicrotask(() => listener({ jobs: [] }));
        return () => {};
      },
    },
    rail: { collapsed: false, show: () => {}, summarize: () => {} },
    asks: { subscribe: () => () => {}, onFocus: () => () => {} },
    point: { openSettings: async () => true },
  } as unknown as PanelProps;
  flushSync(() => root.render(<AutomationPanel {...props} />));
  return host;
}

const unreadableLine = (host: HTMLElement) =>
  host.querySelector("[data-automation-unavailable]")?.textContent;

test("the panel says the rules cannot be read in its frame's language, above the rules last read", async () => {
  const host = mount("ar");
  const said = m.automationPanelUnreadable();
  expect(said).not.toBe(AUTOMATION_UNREADABLE);
  await expect.poll(() => unreadableLine(host)).toBe(said);
  expect(host.querySelector('[data-automation-rule="rule_weekly"]')).not.toBeNull();
});

test("in English the line keeps the words the core's reason had", async () => {
  const host = mount("en");
  await expect.poll(() => unreadableLine(host)).toBe(AUTOMATION_UNREADABLE);
});
