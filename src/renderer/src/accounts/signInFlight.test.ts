import * as m from "@shared/i18n/messages.generated";
import type { AuthNotice } from "@shared/providers";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { abandonAccountAdd, FIRST_STEP_MS, runAccountAdd, SignInNoAnswer } from "./signInFlight";

// The bug: a Windows welcome screen said "Connecting Claude" for hours, because
// the home never sent the sign-in's first step. The ask: never stay stuck, and
// end in a clear error instead.

const noticeListeners: ((notice: AuthNotice) => void)[] = [];
const cancel = vi.fn(async () => ({ ok: true as const }));

beforeAll(() => {
  vi.stubGlobal("window", {
    infinitary: {
      auth: {
        onNotice: (listener: (notice: AuthNotice) => void) => {
          noticeListeners.push(listener);
          return () => {};
        },
        onPrompt: () => () => {},
        cancel,
      },
      devices: { onSignIn: () => () => {} },
    },
  });
});

beforeEach(() => {
  vi.useFakeTimers();
  cancel.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

/** An add the home never answers. */
const unanswered = () => new Promise<never>(() => {});

describe("an add whose sign-in sends no first step", () => {
  it("ends after the limit in words naming the provider, and asks the home to stop", async () => {
    const add = runAccountAdd(CLAUDE_PROVIDER_ID, unanswered);
    const ended = expect(add).rejects.toThrow(m.accountsSignInNoAnswer({ name: "Claude" }));
    await vi.advanceTimersByTimeAsync(FIRST_STEP_MS);
    await ended;
    await expect(add).rejects.toBeInstanceOf(SignInNoAnswer);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("keeps waiting once a step came, as a person takes their time in the browser", async () => {
    let settled = false;
    void runAccountAdd("xai", unanswered).finally(() => {
      settled = true;
    });
    for (const listener of noticeListeners)
      listener({ providerId: "xai", kind: "progress", message: "Opening" });
    await vi.advanceTimersByTimeAsync(FIRST_STEP_MS * 2);
    expect(settled).toBe(false);
    expect(cancel).not.toHaveBeenCalled();
  });

  it("ends at once on the person's Cancel before any step", async () => {
    const add = runAccountAdd("openai-codex", unanswered);
    abandonAccountAdd("openai-codex");
    await expect(add).rejects.toThrow("Sign in cancelled");
    await vi.advanceTimersByTimeAsync(FIRST_STEP_MS);
    expect(cancel).not.toHaveBeenCalled();
  });
});
