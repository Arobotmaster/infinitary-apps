/**
 * The home sends the idle form of the detach order only to a computer that
 * lists it (`idle-let-go.md`; the approved plan of INF-7775, part A): an
 * older computer reads that order as a plain detach, which can cut the
 * client's background work, so it is never asked and keeps its client.
 */
import type { WorkOrderChannel } from "@shared/work";
import { describe, expect, it } from "vitest";
import { ANTIGRAVITY_CONTROL_PROFILE } from "../antigravity/antigravitySession";
import { CLAUDE_CONTROL_PROFILE } from "../claude/claudeQueryCore";
import { listsChange } from "../connection/contractChanges";
import { canRequestIdleDetach } from "./placedOpens";
import { PlacedSession, type PlacedSessionLink } from "./placedSession";

function session(
  takesIdleLetGo: boolean,
  letGo = true,
  backend: "claude" | "antigravity" = "claude",
) {
  const profile = backend === "claude" ? CLAUDE_CONTROL_PROFILE : ANTIGRAVITY_CONTROL_PROFILE;
  const orders: { channel: WorkOrderChannel; args: unknown }[] = [];
  const link: PlacedSessionLink = {
    task: "t-1",
    backend,
    recordDir: "/tmp/t-1",
    callbacks: undefined,
    order: async (channel, args) => {
      orders.push({ channel, args });
      return { ok: true, letGo } as never;
    },
    inReach: () => true,
    takesIdleLetGo: () => takesIdleLetGo,
    takesFirstSteer: () => false,
    takesBackgroundCommands: () => false,
    copy: async () => {},
    interrupted: () => "",
    unheard: () => "",
    released: () => {},
  };
  const placed = new PlacedSession(link, profile, {
    sessionId: "0f3a2c1e-5b6d-4e7f-8a9b-0c1d2e3f4a5b",
    backend,
    controlProfile: profile,
    streaming: false,
  });
  return { placed, orders };
}

describe("a waiting client held on a computer that runs work", () => {
  it("is asked to go in the idle form, and answers what the computer decided", async () => {
    const kept = session(true, false);
    expect(await kept.placed.letGoIdle()).toBe(false);
    expect(kept.orders).toEqual([
      {
        channel: "inf:session:detach",
        args: [{ orderId: expect.stringMatching(/^detach:/), task: "t-1", idle: true }],
      },
    ]);
    expect(await session(true, true).placed.letGoIdle()).toBe(true);
  });

  // Upstream #1312: Claude's available idle order does not imply a safe Antigravity detach.
  it("sends no Antigravity idle detach to a helper without the process guard", async () => {
    const olderChanges = ["idle-let-go", "antigravity-on-computers"];
    const allowed = (changes: string[]) =>
      canRequestIdleDetach("antigravity", (change) => listsChange(changes, change));
    const older = session(allowed(olderChanges), true, "antigravity");
    expect(await older.placed.letGoIdle()).toBe(false);
    expect(older.orders).toEqual([]);

    const updated = session(
      allowed([...olderChanges, "workspace-resource-controls"]),
      true,
      "antigravity",
    );
    expect(await updated.placed.letGoIdle()).toBe(true);
    expect(updated.orders).toEqual([
      {
        channel: "inf:session:detach",
        args: [{ orderId: expect.any(String), task: "t-1", idle: true }],
      },
    ]);
  });

  it("is never asked on a computer without the idle form", async () => {
    const older = session(false);
    expect(await older.placed.letGoIdle()).toBe(false);
    expect(older.orders).toEqual([]);
  });
});
