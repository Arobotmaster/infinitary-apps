import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import * as m from "../../src/shared/i18n/messages.generated";
import type { SecretsView } from "../../src/shared/secrets";
import { fakeBridge } from "./bridge";
import { freshHome } from "./freshHome";
import { openSize, openWindow } from "./window";

// Intent: INF-13473's finding - a secret's row in Settings → Secrets names
// only a use that gave the secret out, so a request refused after a copy
// leaves the row on that copy. A copy confirmed from another computer still
// says so (docs/secrets.md, "Copying a value"), though the newer refused
// request follows it in Use history.
// Data: the view the controller sends for one secret copied from a MacBook
// Air on December 14 at noon UTC and asked for by a task on December 15,
// refused; noon keeps both days the same in every time zone this runs in.
const COPIED_AT = Date.UTC(2026, 11, 14, 12);
const REFUSED_AT = Date.UTC(2026, 11, 15, 12);

test("a copy from another computer stays the row's last use when a later request was refused", async () => {
  await openSize();
  const home = freshHome();
  const view: SecretsView = {
    ...(home["inf:secrets:view"] as SecretsView),
    availability: "available",
    entries: [
      {
        ref: "website-staging",
        label: "Website deployment",
        version: 1,
        revision: "a".repeat(64),
        updatedAt: COPIED_AT - 60_000,
        environment: "Staging",
        lastRequest: COPIED_AT,
        lastCopied: true,
      },
    ],
    history: [
      {
        request: "8d0c7b9e-1f43-4c55-9a51-2e3b7f0d6c21",
        intent: "copy:8d0c7b9e-1f43-4c55-9a51-2e3b7f0d6c21",
        program: "",
        secrets: ["website-staging"],
        reason: "",
        requestedAt: COPIED_AT,
        state: "completed",
        approval: "remote",
        device: "3D1F9B42-7A6C-4E85-B0D3-5C2E8F1A9B64",
        computer: "MacBook Air",
        copied: true,
      },
      {
        request: "f2a61c0d-77b9-4f0e-b3d4-91c8a5e6d702",
        intent: "task:deploy-task:deploy-1",
        program: "/bin/sh",
        secrets: ["website-staging"],
        reason: "Deploy the website to staging",
        requestedAt: REFUSED_AT,
        state: "denied",
      },
    ],
  };
  const bridge = fakeBridge({
    ...home,
    "inf:secrets:shown": { shown: true },
    "inf:secrets:view": view,
  });
  await openWindow(bridge);
  await userEvent.click(page.getByRole("button", { name: m.shellTopBarSettings(), exact: true }));
  await userEvent.click(page.getByRole("tab", { name: m.panelSettingsSecrets(), exact: true }));
  const status = () =>
    document.querySelector('[data-secret-row="website-staging"] .fm-secrets-key-status')
      ?.textContent ?? "";

  await expect.poll(status).toBe(m.settingsSecretsCopyAuthorizedDate({ when: "Dec 14" }));
});
