import * as m from "@shared/i18n/messages.generated";
import { type AuthNotice, CLAUDE_PROVIDER_ID, type ProviderView } from "@shared/providers";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { button, chooseAtWelcome, gone, shown } from "./devicesTab";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

/**
 * INF-13579: a person on Windows pressed Claude on the welcome screen and it
 * said "Connecting Claude" for hours, with nothing to press and no words.
 * The captain's ask: "we should not get stuck... if anything, we need to
 * show clear errors". While the home has sent no step of the sign-in, the
 * screen offers Cancel at once, and the step that says Claude is opening
 * offers Cancel too, by click and by keyboard (docs/keyboard.md).
 */

/** Claude's chip as a computer with Claude Code offers it: its one way in starts at once. */
const CLAUDE: ProviderView = {
  id: CLAUDE_PROVIDER_ID,
  name: "Claude",
  tier: "subscription",
  authTypes: ["oauth"],
  connected: false,
  billedPerToken: false,
};

const OPENING: AuthNotice = {
  providerId: CLAUDE_PROVIDER_ID,
  kind: "progress",
  message: "Opening Claude in your browser to sign in...",
};

test("Connecting a subscription that sends no step offers Cancel, and the opening step does too", async () => {
  // The home that never answers: the add stays out, as it did on that PC.
  const bridge = fakeBridge({
    ...freshHome(),
    "inf:auth:providers": [CLAUDE],
    "inf:accounts:add": () => new Promise(() => {}),
    "inf:auth:cancel": { ok: true },
  });
  await openSize();
  await openWindow(bridge);
  await chooseAtWelcome("here");
  const gate = await shown('[data-first-run-gate="open"]');

  // Section: the press goes out, nothing comes back, and Cancel is there at once.
  await userEvent.click(await shown(`[data-connect-provider="${CLAUDE_PROVIDER_ID}"]`));
  const connecting = await shown(`[data-connecting="Claude"]`);
  expect(connecting.textContent).toBe(m.shellGateConnecting({ name: "Claude" }));
  await userEvent.click(button(gate, m.accountsConnectCancel()));
  await gone("[data-connecting]");
  await shown(`[data-connect-provider="${CLAUDE_PROVIDER_ID}"]`);
  expect(bridge.requests("inf:auth:cancel")).toHaveLength(1);
  expect(gate.querySelector('[role="alert"]')).toBeNull();

  // Section: pressed again, the home says Claude is opening; that step offers
  // Cancel, and Enter on it ends the sign-in.
  await userEvent.click(await shown(`[data-connect-provider="${CLAUDE_PROVIDER_ID}"]`));
  await shown("[data-connecting]");
  bridge.push("inf:auth:notice", OPENING);
  const step = await shown('[data-sign-in-notice="progress"]');
  expect(step.textContent).toContain(OPENING.message);
  button(step, m.accountsConnectCancel()).focus();
  await userEvent.keyboard("{Enter}");
  expect(bridge.requests("inf:auth:cancel")).toHaveLength(2);
});
