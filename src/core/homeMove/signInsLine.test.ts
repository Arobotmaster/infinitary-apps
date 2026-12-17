import { describe, expect, it } from "vitest";
import { signInsLine } from "./signInsLine";
import { HOME_MOVE_WORDS } from "./words";

// The bug this guards: a first mate moved onto a computer with none of its sign-ins stopped
// answering with no word before the move. The Ready list says so before Move now and offers each sign-in there.
describe("the move's Ready list note on sign-ins", () => {
  const signedIn = {
    providers: () => [
      { id: "anthropic-claude", name: "Claude" },
      { id: "openai-codex", name: "Codex" },
    ],
    forges: () => [{ host: "github.com", name: "GitHub" }],
  };
  const line = (chosen: string | null, there: { providers: string[]; forges: string[] } | null) =>
    signInsLine(
      { ...signedIn, firstMateProvider: () => chosen, signInsThere: async () => there },
      "mini",
      "Mac mini",
    );

  it("warns when the destination holds no subscription and no model is chosen, offering each sign-in there", async () => {
    expect(await line(null, { providers: [], forges: [] })).toEqual({
      gaps: [
        {
          id: "sign-ins",
          level: "notes",
          tone: "warn",
          text: `${HOME_MOVE_WORDS.signInAgain("Mac mini", ["Claude", "Codex", "GitHub"])} ${HOME_MOVE_WORDS.firstMateStops("Mac mini", ["Claude", "Codex"])}`,
        },
      ],
      missing: {
        providers: [
          { id: "anthropic-claude", name: "Claude" },
          { id: "openai-codex", name: "Codex" },
        ],
        forges: [{ host: "github.com", name: "GitHub" }],
      },
    });
  });

  it("warns for a chosen model's provider the destination lacks, though it holds another", async () => {
    expect(
      await line("openai-codex", { providers: ["anthropic-claude"], forges: ["github.com"] }),
    ).toEqual({
      gaps: [
        {
          id: "sign-ins",
          level: "notes",
          tone: "warn",
          text: `${HOME_MOVE_WORDS.signInAgain("Mac mini", ["Codex"])} ${HOME_MOVE_WORDS.firstMateStops("Mac mini", ["Codex"])}`,
        },
      ],
      missing: { providers: [{ id: "openai-codex", name: "Codex" }], forges: [] },
    });
  });

  it("names a lacking sign-in without the warning while the first mate keeps answering there", async () => {
    const kept = await line("anthropic-claude", {
      providers: ["anthropic-claude"],
      forges: ["github.com"],
    });
    expect(kept.gaps).toEqual([
      { id: "sign-ins", level: "notes", text: HOME_MOVE_WORDS.signInAgain("Mac mini", ["Codex"]) },
    ]);
  });

  it("gives no warning and nothing to start from a destination that has not said what it holds", async () => {
    expect(await line("openai-codex", null)).toEqual({
      gaps: [
        {
          id: "sign-ins",
          level: "notes",
          text: HOME_MOVE_WORDS.signInAgain("Mac mini", ["Claude", "Codex", "GitHub"]),
        },
      ],
    });
  });
});
