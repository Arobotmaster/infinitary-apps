import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import * as m from "../../src/shared/i18n/messages.generated";
import type { SecretsView } from "../../src/shared/secrets";
import { fakeBridge } from "./bridge";
import { freshHome, subscribed } from "./freshHome";
import { messageBox } from "./prompt";
import { openSize, openWindow } from "./window";

// Intent: outside report #1491 - the notice sends a person to Windows Settings
// to set the password their account lacks; back in the app with one set, the
// notice is gone and Move from another tool starts.
test("the notice about a missing Windows password comes down on the way back from setting one", async () => {
  await openSize();
  const home = subscribed(freshHome());
  const able = { ...(home["inf:secrets:view"] as SecretsView), availability: "available" } as const;
  const bridge = fakeBridge({
    ...home,
    "inf:secrets:shown": { shown: true, crewOff: true },
    "inf:secrets:view": { ...able, allows: "nowhere", install: "other", noPassword: true },
  });
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: m.shellTopBarSettings(), exact: true }));
  await userEvent.click(page.getByRole("tab", { name: m.panelSettingsSecrets(), exact: true }));
  const move = () => document.querySelector<HTMLElement>("[data-secrets-move]");
  await expect.poll(() => move()?.getAttribute("aria-disabled")).toBe("true");

  bridge.answer("inf:secrets:shown", { shown: true });
  bridge.answer("inf:secrets:view", { ...able, allows: "here", install: "other" });
  window.dispatchEvent(new Event("focus"));
  await expect.poll(() => document.querySelector("[data-secrets-crew-off]")).toBeNull();
  expect(move()?.getAttribute("aria-disabled")).not.toBe("true");
  await userEvent.click(move() as HTMLElement);
  await expect.poll(() => messageBox()?.value).toBe(m.settingsSecretsMoveDraft());
});
