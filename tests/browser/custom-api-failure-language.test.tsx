import type { CustomApiView } from "@shared/customApi";
import { expect, test } from "vitest";
import { page, userEvent } from "vitest/browser";
import { fakeBridge } from "./bridge";
import { held, shown } from "./devicesTab";
import { freshHome, subscribed } from "./freshHome";
import { openSize, openWindow } from "./window";

// #319 review: reopening a failed draft shows local errors in the current language,
// but preserves the server's own words.
test("A failed custom API draft keeps its models and translates its errors when reopened", async () => {
  const address = "https://llm.lab.example/v1";
  const label = "Lab server";
  const ids = ["qwen3-32b", "qwen3-14b"];
  const draft: CustomApiView = {
    draftId: "draft-lab-1",
    label,
    baseUrl: address,
    mode: "private",
    protocol: "openai-completions",
    keyPresent: true,
    noKey: false,
    headers: [],
    enabled: true,
    allowStorageDefault: false,
    certificates: [],
    models: ids.map((id) => ({
      id,
      context: 32_768,
      output: 8_192,
      checked: false,
      state: "untested",
    })),
  };
  const check = held<CustomApiView>();
  const bridge = fakeBridge({
    ...subscribed(freshHome()),
    "inf:settings:appearance:set": (appearance) => appearance,
    "inf:accounts:custom:address": { destination: address, network: "private" },
    "inf:accounts:custom:connect": { view: draft, listed: [] },
    "inf:accounts:custom:check": () => check.promise,
    "inf:accounts:custom:cancel": { ok: true },
  });
  await openSize();
  await openWindow(bridge);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: "Intelligence", exact: true }).click();
  await userEvent.click(await shown('[data-connect-chips="foot"] [data-connect-custom-api]'));
  await userEvent.fill(page.getByLabelText("Name", { exact: true }), label);
  await userEvent.fill(page.getByLabelText("Address", { exact: true }), address);
  await userEvent.fill(await shown('.fm-custom-dialog input[type="password"]'), "local-test-key");
  for (const id of ids) {
    await page.getByRole("button", { name: "+ Add by hand", exact: true }).click();
    await userEvent.fill(page.getByLabelText("Model ID", { exact: true }).last(), id);
  }
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => bridge.requests("inf:accounts:custom:check")).toHaveLength(2);
  await userEvent.keyboard("{Escape}");
  check.resolve({
    ...draft,
    models: draft.models.map((model) =>
      model.id === "qwen3-32b"
        ? { ...model, state: "incompatible", category: "malformed" }
        : {
            ...model,
            state: "incompatible",
            category: "server",
            status: 400,
            reason: "This model is not enabled on this gateway.",
          },
    ),
  });
  await expect.element(page.getByRole("button", { name: "Not saved.", exact: true })).toBeVisible();
  await userEvent.click(await shown('[data-settings-tab="appearance"]'));
  const changeLanguage = async (language: "cs" | "pl") =>
    userEvent.selectOptions(await shown('[data-setting="language"] select'), language);
  const rowError = "[data-custom-model-row] [role=alert]";
  const saveError = '[data-custom-error="save"]';
  await changeLanguage("cs");
  await expect.element(page.getByRole("button", { name: "Neuloženo.", exact: true })).toBeVisible();
  expect
    .soft(document.querySelector(rowError)?.textContent)
    .toBe("Model qwen3-32b poslal odpověď, kterou aplikace Infinitary nedokázala přečíst.");
  expect
    .soft(document.querySelector(saveError)?.textContent)
    .toBe("Server požadavek odmítl. Uvedl: „This model is not enabled on this gateway.”");
  await changeLanguage("pl");
  await page.getByRole("button", { name: "Nie zapisano.", exact: true }).click();

  const form = page.getByRole("dialog", { name: "Dodaj własne API" });
  await expect.element(form.getByLabelText("Nazwa", { exact: true })).toHaveValue(label);
  const modelIds = form.getByLabelText("ID modelu", { exact: true });
  await expect.element(modelIds.first()).toHaveValue("qwen3-32b");
  await expect.element(modelIds.last()).toHaveValue("qwen3-14b");
  expect
    .soft(await shown(rowError))
    .toHaveTextContent("Model qwen3-32b wysłał odpowiedź, której Infinitary nie zdołało odczytać.");
  expect
    .soft(await shown(saveError))
    .toHaveTextContent(
      "Serwer odrzucił żądanie. Jego odpowiedź: „This model is not enabled on this gateway.”",
    );
  expect(bridge.requests("inf:accounts:custom:check")).toHaveLength(2);
  expect(bridge.requests("inf:accounts:custom:save")).toEqual([]);
});
