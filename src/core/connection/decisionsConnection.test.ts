import { DEFAULT_DECISIONS, type DecisionsView } from "@shared/decisions";
import { expect, it } from "vitest";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import type { CoreDispatch } from "../dispatcher";

it("keeps decision settings readable by an older view after the network telemetry merge", async () => {
  const settings: DecisionsView = {
    settings: {
      ...DEFAULT_DECISIONS,
      answerer: { kind: "provider", provider: "opencode-go", model: "jev-1.14" },
      egress: { "opencode-go": { enabled: true, consentedVersion: 2 } },
    },
    stateVersion: 1,
    providers: [
      {
        provider: "opencode-go",
        models: [{ id: "jev-1.14", name: "Jev 1.14", vendor: "TypeSafe", inputPrice: 0.042 }],
        state: "ready",
        consented: true,
        last: null,
      },
    ],
    natives: [],
  };
  const dispatch = (async () => settings) as CoreDispatch;
  const at = await home({ dispatch });
  const view = await connectClient(await at.join("view"), { changes: [] });
  const answer = await view.invoke("inf:settings:decisions", []);
  expect(answer.settings.answerer).toEqual({ kind: "adapted", offering: "auto" });
  expect(answer.providers).toBeUndefined();
});
