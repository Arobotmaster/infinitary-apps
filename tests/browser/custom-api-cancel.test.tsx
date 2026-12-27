import type { CustomApiConnectResult, CustomApiView } from "@shared/customApi";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { userEvent } from "vitest/browser";
import { CustomApiDialog, CustomApiForm } from "../../src/renderer/src/accounts/CustomApiForm";
import { CustomApiHost } from "../../src/renderer/src/accounts/CustomApiHost";
import { deferred } from "../helpers/deferred";
import { fakeBridge } from "./bridge";
import { button, shown } from "./devicesTab";

// INF-3307 audit: Cancel during a custom API save still saved the account.
// Save first reaches the server for a draft; a Cancel pressed while that
// answer is on its way had no draft to cancel, so the form's Save went on
// with the draft once it came - checked each model and saved the
// connection the person had just cancelled (docs/custom-api.md).

const SAVED: CustomApiView = {
  accountId: "lab-connection",
  label: "Lab server",
  baseUrl: "https://llm.lab.example/v1",
  mode: "private",
  protocol: "openai-completions",
  keyPresent: true,
  noKey: false,
  headers: [],
  enabled: true,
  allowStorageDefault: false,
  certificates: [],
  models: [{ id: "qwen3-32b", context: 32_768, output: 8_192, checked: true, state: "checked" }],
};
/** The draft the server's reach prepared, as the home answers it. */
const DRAFT: CustomApiView = { ...SAVED, accountId: undefined, draftId: "draft-lab-1" };

test("Cancel while Save reaches the server saves nothing, and lets the draft that answers later go (INF-3307 audit)", async () => {
  let reached!: (result: CustomApiConnectResult) => void;
  const bridge = fakeBridge({
    "inf:accounts:custom:profiles": [],
    "inf:accounts:custom:address": {
      destination: "https://llm.lab.example/v1",
      network: "private",
    },
    // The server's answer is on its way while the person presses Cancel.
    "inf:accounts:custom:connect": () =>
      new Promise<CustomApiConnectResult>((resolve) => {
        reached = resolve;
      }),
    "inf:accounts:custom:check": () => ({
      ...DRAFT,
      models: DRAFT.models.map((model) => ({ ...model, checked: true, state: "checked" })),
    }),
    "inf:accounts:custom:save": () => SAVED,
    "inf:accounts:custom:cancel": { ok: true },
  });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  // As Settings draws it: Cancel closes the dialog, which takes the form away.
  root.render(<CustomApiForm original={SAVED} onClose={() => root.render(null)} />);
  try {
    await shown(".fm-custom-body");
    await userEvent.click(button(mount, "Save"));
    await expect.poll(() => bridge.requests("inf:accounts:custom:connect").length).toBe(1);

    await userEvent.click(button(mount, "Cancel"));
    expect(mount.querySelector(".fm-custom-body")).toBeNull();
    reached({ view: DRAFT, listed: [{ id: "qwen3-32b", context: 32_768, output: 8_192 }] });

    await expect
      .poll(
        () =>
          bridge.requests("inf:accounts:custom:cancel").length +
          bridge.requests("inf:accounts:custom:save").length,
      )
      .toBeGreaterThan(0);
    expect(bridge.requests("inf:accounts:custom:save")).toEqual([]);
    expect(bridge.requests("inf:accounts:custom:cancel")).toEqual([[DRAFT.draftId]]);
    expect(bridge.requests("inf:accounts:custom:check")).toEqual([]);
  } finally {
    root.unmount();
    mount.remove();
  }
});

for (const outcome of ["save", "cancel", "failure"] as const) {
  test(`A background check survives leaving Settings: ${outcome} (#319)`, async () => {
    const connection = deferred<CustomApiConnectResult>();
    const check = deferred<CustomApiView>();
    const reach = () =>
      connection.resolve({
        view: {
          ...DRAFT,
          models: DRAFT.models.map((model) => ({ ...model, checked: false, state: "untested" })),
        },
        listed: [],
      });
    const bridge = fakeBridge({
      "inf:accounts:custom:profiles": [],
      "inf:accounts:custom:address": { destination: SAVED.baseUrl, network: "private" },
      "inf:accounts:custom:connect": () => connection.promise,
      "inf:accounts:custom:check": () => check.promise,
      "inf:accounts:custom:save": () => SAVED,
      "inf:accounts:custom:cancel": { ok: true },
    });
    Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
    const mount = document.createElement("div");
    document.body.append(mount);
    const root = createRoot(mount);
    const leave = () =>
      root.render(
        <CustomApiHost>
          <input data-work />
        </CustomApiHost>,
      );
    const open = (label: string) =>
      root.render(
        <CustomApiHost>
          <CustomApiDialog label={label} onClose={leave}>
            <CustomApiForm original={SAVED} onClose={leave} />
          </CustomApiDialog>
        </CustomApiHost>,
      );
    open("Edit");
    try {
      await shown(".fm-custom-body");
      await userEvent.click(button(document.body, "Save"));
      await expect.poll(() => bridge.requests("inf:accounts:custom:connect").length).toBe(1);
      if (outcome !== "save") {
        reach();
        await expect.poll(() => bridge.requests("inf:accounts:custom:check").length).toBe(1);
      }
      if (outcome === "cancel") await userEvent.keyboard("{Escape}");
      else await userEvent.click(button(document.body, "Keep checking in background"));
      await shown(".fm-custom-return");
      // Hiding releases the opener without unmounting its running form.
      const input = (await shown("[data-work]")) as HTMLInputElement;
      await userEvent.type(input, "work");
      expect(input.value).toBe("work");
      if (outcome === "save") {
        expect(button(document.body, "Reaching the server…")).toBeVisible();
        expect(bridge.requests("inf:accounts:custom:check")).toEqual([]);
        reach();
        await expect.poll(() => bridge.requests("inf:accounts:custom:check").length).toBe(1);
        await expect
          .poll(() => document.querySelector(".fm-custom-return")?.textContent)
          .toBe("Checking 0 of 1…");
      }
      const resume = async () => userEvent.click(await shown(".fm-custom-return button"));
      if (outcome === "cancel") {
        for (const label of ["Edit", "Add"]) {
          open(label);
          await shown('.fm-custom-overlay [aria-label="Edit"]');
          expect(bridge.requests("inf:accounts:custom:connect")).toHaveLength(1);
          await userEvent.keyboard("{Escape}");
          await shown(".fm-custom-return");
        }
        await resume();
        await userEvent.click(button(document.body, "Cancel"));
        await expect
          .poll(() => bridge.requests("inf:accounts:custom:cancel"))
          .toEqual([[DRAFT.draftId]]);
      }
      check.resolve(
        outcome === "failure"
          ? {
              ...DRAFT,
              models: DRAFT.models.map((model) => ({
                ...model,
                checked: false,
                state: "incompatible" as const,
                category: "malformed" as const,
              })),
            }
          : DRAFT,
      );
      if (outcome === "save") {
        await expect
          .poll(() => document.querySelector(".fm-custom-return")?.textContent)
          .toContain("Connection saved");
        expect(bridge.requests("inf:accounts:custom:save")).toEqual([[DRAFT.draftId, false]]);
        open("Add");
        await shown('.fm-custom-overlay [aria-label="Add"]');
        expect(button(document.body, "Save").disabled).toBe(false);
      } else {
        if (outcome === "failure") {
          await expect
            .poll(() => document.querySelector(".fm-custom-return")?.textContent)
            .toContain("Not saved");
          await resume();
          await shown("[data-custom-model-row] [role=alert]");
        }
        expect(bridge.requests("inf:accounts:custom:save")).toEqual([]);
      }
    } finally {
      root.unmount();
      mount.remove();
    }
  });
}

test("Cancel is disabled while committing, and first setup reopens model choice from Connection saved", async () => {
  let resolveSave!: (view: CustomApiView) => void;
  const bridge = fakeBridge({
    "inf:accounts:custom:profiles": [],
    "inf:accounts:custom:address": { destination: SAVED.baseUrl, network: "private" },
    "inf:accounts:custom:connect": {
      view: {
        ...DRAFT,
        models: DRAFT.models.map((model) => ({
          ...model,
          checked: false,
          state: "untested" as const,
        })),
      },
      listed: [],
    },
    "inf:accounts:custom:check": () => DRAFT,
    "inf:accounts:custom:save": () =>
      new Promise<CustomApiView>((resolve) => {
        resolveSave = resolve;
      }),
    "inf:accounts:custom:cancel": { ok: true },
    "inf:accounts:list": [
      {
        id: SAVED.accountId ?? "lab-connection",
        providerId: "fm-custom-0123456789abcdef",
        label: SAVED.label,
        kind: "api_key",
        enabled: true,
        connected: true,
        pinned: false,
        createdAt: 1,
      },
    ],
  });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  const leave = () => root.render(<CustomApiHost>{null}</CustomApiHost>);
  root.render(
    <CustomApiHost>
      <CustomApiDialog label="Add custom API" onClose={leave}>
        <CustomApiForm original={SAVED} firstSetup onClose={leave} />
      </CustomApiDialog>
    </CustomApiHost>,
  );
  try {
    await shown(".fm-custom-body");
    await userEvent.click(button(document.body, "Save"));
    await expect.poll(() => bridge.requests("inf:accounts:custom:save").length).toBe(1);
    expect(button(document.body, "Cancel").disabled).toBe(true);
    await userEvent.click(button(document.body, "Keep checking in background"));
    await shown(".fm-custom-return");
    resolveSave(SAVED);
    await expect
      .poll(() => document.querySelector(".fm-custom-return")?.textContent)
      .toContain("Connection saved");
    await userEvent.click(await shown(".fm-custom-return button"));
    await shown("[data-custom-choose]");
  } finally {
    root.unmount();
    mount.remove();
  }
});
