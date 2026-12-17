import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { setup as cardServiceSetup } from "../../../tests/helpers/cardServiceHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { CoreServices } from "../coreServices";
import type { CoreEventSink } from "../events";
import type { CardService } from "../orchestrator/cardService";
import { keepSignInsToAsk, SIGN_IN_AGAIN_CARD, SIGN_IN_AGAIN_FILE } from "./signInAgain";
import { askSignInsAgainAt } from "./wiring";

/**
 * The cards a moved first mate raises for the sign-ins its old home had
 * (docs/devices.md, "What stays"). The captain's ask: a GitLab card they no
 * longer needed had no way to decline it, and nothing took it down.
 */

const GITLAB = `${SIGN_IN_AGAIN_CARD}forge-gitlab.com`;
const CODEBERG = `${SIGN_IN_AGAIN_CARD}forge-codeberg.org`;
const CLAUDE = `${SIGN_IN_AGAIN_CARD}provider-claude`;

/** A new home after a move from MacBook Pro, signed in to nothing, with the projects and rules given. */
function newHome(input: { projectHosts: string[]; listening?: Record<string, number> }) {
  const userData = scratchDir("infinitary-sign-in-again-");
  keepSignInsToAsk(userData, "MacBook Pro", {
    providers: [{ id: "claude", name: "Claude" }],
    forges: [
      { host: "gitlab.com", name: "GitLab" },
      { host: "codeberg.org", name: "Codeberg" },
    ],
  });
  const harness = cardServiceSetup();
  const sinks: CoreEventSink[] = [];
  const start = (cards: CardService) => {
    const services = {
      paths: { userData },
      supervisor: { cards },
      vault: { list: () => [] },
      forges: { view: () => ({ signIns: [] }) },
      repos: { list: () => input.projectHosts.map((name) => ({ host: { name } })) },
      scheduler: { listeners: (integration: string) => input.listening?.[integration] ?? 0 },
    } as unknown as CoreServices;
    askSignInsAgainAt(services, (sink) => {
      sinks.push(sink);
      return () => {};
    });
  };
  const listed = () =>
    JSON.parse(readFileSync(join(userData, SIGN_IN_AGAIN_FILE), "utf8")).signIns.map(
      (signIn: { id: string }) => signIn.id,
    );
  return {
    userData,
    harness,
    start,
    listed,
    forgesChanged: () => {
      for (const sink of sinks) sink("inf:forges", {} as never);
    },
  };
}

const up = (cards: CardService) =>
  [CLAUDE, GITLAB, CODEBERG].filter((id) => cards.get(id) !== undefined);

describe("a moved first mate's sign-in cards", () => {
  it("offer Not now, and a card closed with it is never raised again, after a restart too", () => {
    const home = newHome({ projectHosts: ["gitlab.com"] });
    const cards = home.harness.make();
    home.start(cards);
    const gitlab = cards.get(GITLAB);
    expect(gitlab?.title).toBe("Sign in to GitLab on this computer");
    expect(
      gitlab?.actions.map(({ id, label, declines, effect }) => ({ id, label, declines, effect })),
    ).toEqual([
      {
        id: "sign-in",
        label: "Sign in to GitLab",
        declines: undefined,
        effect: { kind: "open", target: "projects", signIn: "gitlab.com" },
      },
      { id: "not-now", label: "Not now", declines: true, effect: undefined },
    ]);

    cards.resolve(gitlab as NonNullable<typeof gitlab>, "not-now", "not-now");
    expect(cards.get(GITLAB)).toBeUndefined();
    home.forgesChanged();
    expect(cards.get(GITLAB)).toBeUndefined();

    const restarted = home.harness.make();
    home.start(restarted);
    expect(up(restarted)).toEqual([CLAUDE]);
  });

  it("take down a host's card once nothing here uses that host, and never ask for a host nothing used", () => {
    const projectHosts = ["gitlab.com"];
    const home = newHome({ projectHosts });
    const cards = home.harness.make();
    home.start(cards);
    // Codeberg holds no project and no rule here: its card never goes up.
    expect(up(cards)).toEqual([CLAUDE, GITLAB]);
    expect(home.listed()).toEqual(["claude", "gitlab.com"]);

    // The last GitLab project goes: its card comes down and the list forgets the host.
    projectHosts.length = 0;
    home.forgesChanged();
    expect(up(cards)).toEqual([CLAUDE]);
    expect(home.listed()).toEqual(["claude"]);
  });

  it("ask for a host an automation rule waits on, with no project there", () => {
    const home = newHome({ projectHosts: [], listening: { gitlab: 1 } });
    const cards = home.harness.make();
    home.start(cards);
    expect(up(cards)).toEqual([CLAUDE, GITLAB]);
  });

  it("bring a card an earlier version raised, with Sign in alone, up to Not now in place", () => {
    const home = newHome({ projectHosts: ["gitlab.com", "codeberg.org"] });
    const cards = home.harness.make();
    home.start(cards);
    const raised = cards.get(GITLAB) as NonNullable<ReturnType<CardService["get"]>>;
    // The card as an earlier version raised it: its first action alone.
    cards.hostCards.raiseHostCard({ ...raised, actions: raised.actions.slice(0, 1) });
    expect(cards.get(GITLAB)?.actions.map((action) => action.id)).toEqual(["sign-in"]);

    home.forgesChanged();
    expect(cards.get(GITLAB)?.actions.map((action) => action.id)).toEqual(["sign-in", "not-now"]);
    expect(cards.get(GITLAB)?.createdAt).toBe(raised.createdAt);
    expect(existsSync(join(home.userData, SIGN_IN_AGAIN_FILE))).toBe(true);
  });
});
