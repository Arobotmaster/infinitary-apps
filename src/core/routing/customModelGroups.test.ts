import { offeringKey } from "@shared/modelSlots";
import { describe, expect, it } from "vitest";
import { QuotaService } from "../quota/quotaService";
import { openInMemoryDatabase } from "../storage/db";
import { DecisionStore } from "../storage/decisionStore";
import { SettingsStore } from "../storage/settingsStore";
import { type AccountModels, ModelSlots } from "./modelSlots";
import { Router } from "./router";

const MODEL_IDS = [
  "codex/gpt-6.3-astra",
  "codex/gpt-6.2-sol",
  "codex/gpt-6.2-terra",
  "codex/gpt-6-sol",
  "codex/gpt-6-luna",
] as const;
const MODEL = MODEL_IDS[0];
const HOME = "fm-custom-3fe72b91fd3e51cf";
const BUILD = "fm-custom-830fa9db5a939a85";
const REVIEW = "fm-custom-bcf69836eb220a3c";
const WORKSHOP = "fm-custom-808f10a6cf97148a";
const PERSONAL = "fm-custom-9221d80867a8b876";

function connection(
  provider: string,
  deviceId?: string,
  ids: readonly string[] = MODEL_IDS,
): AccountModels {
  return {
    accountId: provider,
    accountLabel: `Studio ${deviceId ?? "home"}`,
    deviceId,
    place: deviceId,
    providerId: provider,
    models: ids.map((id) => ({
      provider,
      id,
      reasoningCapabilities: { levels: ["low", "medium", "high"] },
    })),
  };
}

function setup() {
  const db = openInMemoryDatabase();
  const settings = new SettingsStore(db);
  const accounts = [
    connection(HOME),
    connection(BUILD, "Builder"),
    connection(REVIEW, "Reviewer"),
    connection(WORKSHOP, "Workshop", MODEL_IDS.slice(0, 4)),
    connection(PERSONAL, undefined, [MODEL]),
  ];
  const openSlots = () =>
    new ModelSlots({
      settings: new SettingsStore(db),
      accounts: () => accounts,
      quotaModels: () => undefined,
    });
  const slots = openSlots();
  return { accounts, db, openSlots, settings, slots };
}

function group(slots: ModelSlots) {
  slots.editCustomGroup({
    kind: "save",
    name: "Studio gateway",
    members: [
      { provider: HOME, deviceId: null },
      { provider: BUILD, deviceId: "Builder" },
      { provider: REVIEW, deviceId: "Reviewer" },
      { provider: WORKSHOP, deviceId: "Workshop" },
    ],
  });
  const view = slots.view().customGroups;
  const model = view?.models.find((row) => row.id === MODEL);
  if (!view || !model?.shared) throw new Error("The grouped model is missing from Settings.");
  return { id: model.shared.id, key: offeringKey(model), view };
}

describe("Shared custom API models (upstream #2305)", () => {
  it("joins only checked offerings on explicitly grouped connections and keeps concrete identities", () => {
    const { slots, openSlots } = setup();
    const personal = { provider: PERSONAL, id: MODEL };
    const home = { provider: HOME, id: MODEL };
    slots.setSlotMembership(offeringKey(personal), "premium", true);
    slots.setSlotMembership(offeringKey(home), "low", true);
    slots.setReasoning(offeringKey(home), "low", "low");
    const { id, key, view } = group(slots);
    expect(openSlots().slotsOf(home)).toEqual([]);
    expect(view.models.map(({ id }) => id)).toEqual(MODEL_IDS);
    expect(
      view.models
        .find(({ id }) => id === MODEL_IDS[4])
        ?.shared?.computers.map(({ deviceId }) => deviceId),
    ).toEqual([null, "Builder", "Reviewer"]);
    slots.setSlotMembership(key, "high", true);
    expect(openSlots().slotsOf(personal)).toEqual(["premium"]);
    expect(openSlots().namedOfferings(MODEL)).not.toContain(key);
    expect(openSlots().namedSlots(offeringKey({ provider: BUILD, id: MODEL }))).toEqual(["high"]);
    expect(
      openSlots()
        .view()
        .models.filter(({ id }) => id === MODEL)
        .map(({ provider }) => provider)
        .sort(),
    ).toEqual([HOME, BUILD, REVIEW, WORKSHOP, PERSONAL].sort());
    slots.editCustomGroup({ kind: "remove", id });
    expect(openSlots().slotsOf(home)).toEqual(["low"]);
    expect(openSlots().reasoningChoice(home, "low")).toBe("low");
  });

  it("routes actual providers and accounts using inherited, overridden and disabled computer policy", () => {
    const { accounts, db, openSlots, settings, slots } = setup();
    const { id, key } = group(slots);
    slots.setSlotMembership(key, "high", true);
    slots.setReasoning(key, "high", "medium");
    slots.editCustomGroup({
      kind: "computer",
      id,
      deviceId: "Builder",
      model: MODEL,
      change: { kind: "enabled", value: false },
    });
    slots.editCustomGroup({
      kind: "computer",
      id,
      deviceId: "Reviewer",
      model: MODEL,
      change: { kind: "slot", value: "medium" },
    });
    slots.editCustomGroup({
      kind: "computer",
      id,
      deviceId: "Reviewer",
      model: MODEL,
      change: { kind: "reasoning", slot: "medium", value: "low" },
    });

    const router = new Router({
      decisions: new DecisionStore(db),
      settings,
      quota: new QuotaService({
        db,
        broadcast: () => {},
        refresh: async () => ({
          snapshot: {
            generatedAt: "2026-12-01T10:00:00Z",
            fetchedAt: Date.parse("2026-12-01T10:00:00Z"),
            providers: [],
          },
          catalog: { generatedAt: "2026-12-01T10:00:00Z", models: [] },
        }),
      }),
      availableModels: () =>
        accounts
          .filter((account) => account.deviceId === undefined)
          .flatMap((account) => account.models),
      slots: openSlots(),
    });
    const route = (provider: string, deviceId?: string) => {
      const ref = { provider, id: MODEL };
      return router.preview(
        "Tidy the README",
        { kind: "unclear", kind_source: "none" },
        {
          placed: { work: [], samples: [], charges: {} },
          ...(deviceId
            ? {
                pool: {
                  deviceId,
                  note: deviceId,
                  available: [ref],
                  catalog: [{ ...ref, label: MODEL }],
                  modelAccounts: new Map([[offeringKey(ref), `${deviceId}:account`]]),
                },
              }
            : {}),
        },
      );
    };
    const home = route(HOME);
    expect(home.result.choice).toEqual(expect.objectContaining({ provider: HOME, id: MODEL }));
    expect(router.reasoningChoice({ provider: HOME, id: MODEL }, "high")).toBe("medium");
    expect(route(BUILD, "Builder").result.choice).toBeUndefined();
    const reviewer = route(REVIEW, "Reviewer");
    expect(reviewer.result.choice).toEqual(
      expect.objectContaining({ provider: REVIEW, id: MODEL }),
    );
    expect(reviewer.result.servedBucket).toBe("medium");
    expect(reviewer.accountId).toBe("Reviewer:account");
    expect(router.reasoningChoice({ provider: REVIEW, id: MODEL }, "medium", "Reviewer")).toBe(
      "low",
    );

    slots.setReasoning(key, "high", "high");
    slots.editCustomGroup({
      kind: "computer",
      id,
      deviceId: "Reviewer",
      model: MODEL,
      change: { kind: "slot", value: null },
    });
    slots.editCustomGroup({
      kind: "computer",
      id,
      deviceId: "Reviewer",
      model: MODEL,
      change: { kind: "reasoning", slot: "medium", value: null },
    });
    expect(route(REVIEW, "Reviewer").result.servedBucket).toBeUndefined();
    expect(router.reasoningChoice({ provider: REVIEW, id: MODEL }, "high", "Reviewer")).toBe(
      "high",
    );
  });
});
