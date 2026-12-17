import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as m from "@shared/i18n/messages.generated";
import type { AuthNotice, AuthPromptView } from "@shared/providers";
import { CLAUDE_PROVIDER_ID } from "@shared/providers";
import { describe, expect, it, vi } from "vitest";
import {
  accountDir,
  FOLDER_RECORD,
  fakeStore,
  ownFolderAccount,
} from "../../../tests/helpers/claudeAuthClient";
import { asAView } from "../askedFromAView";
import type { AuthInteractionBridge } from "../pi/piAuth";
import {
  CLAUDE_LOGIN_UNFINISHED_THERE_TEXT,
  CLAUDE_LOGIN_UNREADABLE_THERE_TEXT,
  ClaudeAuthBackend,
  MADE_LOGIN_FILE,
} from "./claudeAuth";
import { NO_BROWSER, type RunClaude } from "./claudeCli";
import { type ClaudeStoreRead, claudeCredentialStamp } from "./claudeQuota";

describe("ClaudeAuthBackend on a computer that runs work: a code pasted back", () => {
  const CODE_PAGE =
    "https://claude.com/cai/oauth/authorize?code=true&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback&state=s1";

  /**
   * `elsewhere`: the client is signed in with a login this process cannot
   * see, as one kept only in the saved passwords is to a look that could not
   * reach them. `silent`: its status read gives no answer. `unreachable`: it
   * cannot reach Claude to take the code, and says only "Login failed: ", as
   * 2.1.289 does.
   */
  function pasteClient(
    status: { elsewhere?: boolean; silent?: boolean; unreachable?: boolean } = {},
  ) {
    const seen: { browser?: string; pasted?: string; logins: number } = { logins: 0 };
    const run: RunClaude = async (args, configDir, options) => {
      const marker = join(configDir, "credential");
      if (args[0] === "auth" && args[1] === "login") {
        seen.logins += 1;
        seen.browser = options?.env?.BROWSER;
        options?.onStdout?.("Opening browser to sign in…\nIf the browser didn't open, visit: ");
        options?.onStdout?.(`${CODE_PAGE}\nPaste code here if prompted > `);
        if (!options?.paste) return { code: 1, stdout: "", stderr: "stdin closed" };
        const pasted = await options.paste;
        seen.pasted = pasted;
        if (status.unreachable)
          return {
            code: 1,
            stdout: `Opening browser to sign in…\nIf the browser didn't open, visit: ${CODE_PAGE}\nPaste code here if prompted > `,
            stderr: "Login failed: \n",
          };
        if (pasted !== "good-code#s1")
          return { code: 1, stdout: "", stderr: "Login failed: Invalid authorization code" };
        writeFileSync(marker, "opaque-credential-written-by-the-client");
        return { code: 0, stdout: "Login successful.", stderr: "" };
      }
      if (status.silent) return { code: 1, stdout: "", stderr: "" };
      const loggedIn =
        status.elsewhere === true ||
        (existsSync(marker) && readFileSync(marker, "utf8").length > 0);
      return { code: loggedIn ? 0 : 1, stdout: JSON.stringify({ loggedIn }), stderr: "" };
    };
    return { run, seen };
  }

  function computer(store: string, run: RunClaude, pasteCode = true) {
    return new ClaudeAuthBackend({
      run,
      available: () => true,
      readStore: fakeStore,
      configDir: () => store,
      pasteCode,
    });
  }

  function pasting(answer: (prompt: AuthPromptView) => Promise<string>) {
    const notices: AuthNotice[] = [];
    const prompts: AuthPromptView[] = [];
    const relay: AuthInteractionBridge = {
      prompt: (prompt) => {
        prompts.push(prompt);
        return answer(prompt);
      },
      notify: (notice) => notices.push(notice),
      openExternal: async () => {
        throw new Error("nothing opens a browser on a computer that runs work");
      },
    };
    return { relay, notices, prompts };
  }

  /** A first connect of `acct_p`, whose own folder goes beside the terminal's `store`. */
  const login = (backend: ClaudeAuthBackend, relay: AuthInteractionBridge) =>
    backend.login({
      providerId: CLAUDE_PROVIDER_ID,
      accountId: "acct_p",
      dir: accountDir("paste-vault"),
      type: "oauth",
      bridge: relay,
    });
  const folderOf = (store: string) => join(dirname(store), ".claude-infinitary-p");

  /**
   * The row's Sign in on `acct_p`, already in its own folder beside `store`,
   * which holds the login `saved` when given.
   */
  const signInAgain = (
    store: string,
    backend: ClaudeAuthBackend,
    relay: AuthInteractionBridge,
    saved?: string,
  ) => {
    const own = ownFolderAccount(store, "p");
    if (saved !== undefined) writeFileSync(join(own.folder, "credential"), saved);
    return backend.login({ ...own.ref, type: "oauth", bridge: relay, again: true });
  };

  // The goal: the same Claude account cannot connect twice.
  it("refuses the same Claude account twice on a computer that runs work, and deletes the new folder", async () => {
    const client = pasteClient();
    const store = accountDir("paste-second");
    const first = ownFolderAccount(store, "first");
    writeFileSync(join(first.folder, "credential"), "the-first-accounts-login");
    const backend = new ClaudeAuthBackend({
      run: async (args, configDir, options) => {
        if (args[1] !== "logout") return client.run(args, configDir, options);
        writeFileSync(join(configDir, "credential"), "");
        return { code: 0, stdout: "", stderr: "" };
      },
      available: () => true,
      // Both logins belong to one Claude account, as the stamp reads it.
      readStore: async (dir) => {
        const read = await fakeStore(dir);
        return read.state === "present"
          ? { ...read, identity: { accountUuid: "account-a" } }
          : read;
      },
      configDir: () => store,
      pasteCode: true,
    });
    const { relay } = pasting(async () => "good-code#s1");
    await expect(
      backend.login({
        providerId: CLAUDE_PROVIDER_ID,
        accountId: "acct_p",
        dir: accountDir("paste-second-vault"),
        type: "oauth",
        bridge: relay,
        relatedAccounts: [first.ref],
      }),
    ).rejects.toThrow(m.accountsClaudeAlreadyConnected());
    expect(client.seen.pasted).toBe("good-code#s1");
    expect(existsSync(folderOf(store))).toBe(false);
    expect(readFileSync(join(first.folder, "credential"), "utf8")).toBe("the-first-accounts-login");
  });

  it("sends the link whose page shows a code, takes the code pasted back, and opens no browser", async () => {
    const client = pasteClient();
    const store = accountDir("paste");
    const { relay, notices, prompts } = pasting(async () => "good-code#s1");
    await login(computer(store, client.run), relay);

    expect(client.seen.browser).toBe(NO_BROWSER);
    expect(notices).toContainEqual(
      expect.objectContaining({ kind: "auth_url", url: CODE_PAGE, accountId: "acct_p" }),
    );
    expect(prompts).toEqual([
      expect.objectContaining({ kind: "manual_code", providerId: CLAUDE_PROVIDER_ID }),
    ]);
    expect(client.seen.pasted).toBe("good-code#s1");
    expect(existsSync(join(folderOf(store), "credential"))).toBe(true);
    expect(existsSync(join(store, "credential"))).toBe(false);
  });

  // A sign-in asked from another computer opens where the person is
  // (docs/view.md, "Pages it would open"), and the first mate's own window
  // still lets the client open its browser.
  it("opens a paired view's sign-in on that view, and no browser on the first mate's computer", async () => {
    const client = pasteClient();
    const opened: string[] = [];
    const { relay } = pasting(async () => "good-code#s1");
    relay.openExternal = async (url) => {
      opened.push(url);
    };
    await asAView(() => login(computer(accountDir("view"), client.run, false), relay));
    expect(client.seen.browser).toBe(NO_BROWSER);
    expect(opened).toEqual([CODE_PAGE]);
    expect(client.seen.pasted).toBe("good-code#s1");
  });

  it("lets the client open its browser for the first mate's own window", async () => {
    const client = pasteClient();
    const opened: string[] = [];
    const { relay } = pasting(async () => "good-code#s1");
    relay.openExternal = async (url) => {
      opened.push(url);
    };
    await login(computer(accountDir("window"), client.run, false), relay);
    expect(client.seen.browser).toBeUndefined();
    expect(opened).toEqual([]);
  });

  it("signs a new account in into its own folder over a login already there, and leaves that login", async () => {
    const client = pasteClient();
    const store = accountDir("paste-live");
    writeFileSync(join(store, "credential"), "already-signed-in");
    const { relay, prompts } = pasting(async () => "good-code#s1");
    await login(computer(store, client.run), relay);
    expect(client.seen.logins).toBe(1);
    expect(prompts).toEqual([expect.objectContaining({ kind: "manual_code" })]);
    expect(readFileSync(join(store, "credential"), "utf8")).toBe("already-signed-in");
    expect(existsSync(join(folderOf(store), "credential"))).toBe(true);
  });

  it("signs in again over the refused sign-in with a pasted code, in the account's own folder", async () => {
    const client = pasteClient();
    const store = accountDir("paste-again");
    writeFileSync(join(store, "credential"), "the-terminal-login");
    const { relay, prompts } = pasting(async () => "good-code#s1");
    await signInAgain(store, computer(store, client.run), relay, "refused-by-anthropic");
    expect(client.seen.logins).toBe(1);
    expect(client.seen.browser).toBe(NO_BROWSER);
    expect(prompts).toEqual([expect.objectContaining({ kind: "manual_code" })]);
    expect(readFileSync(join(folderOf(store), "credential"), "utf8")).toBe(
      "opaque-credential-written-by-the-client",
    );
    expect(readFileSync(join(store, "credential"), "utf8")).toBe("the-terminal-login");
  });

  it("adopts a login Claude says is there when the store reads as empty, and asks for nothing", async () => {
    const client = pasteClient({ elsewhere: true });
    const { relay, notices, prompts } = pasting(async () => "unused");
    const store = accountDir("paste-elsewhere");
    await signInAgain(store, computer(store, client.run), relay);
    // Nobody at that screen would see a login replaced, so none is.
    expect(client.seen.logins).toBe(0);
    expect(prompts).toEqual([]);
    expect(notices.map((notice) => notice.message)).toContain(
      "Using the Claude login on this computer.",
    );
  });

  it("starts no sign-in there when Claude cannot say whether it is signed in", async () => {
    const client = pasteClient({ silent: true });
    const { relay, prompts } = pasting(async () => "unused");
    const store = accountDir("paste-silent");
    await expect(signInAgain(store, computer(store, client.run), relay)).rejects.toThrow(
      CLAUDE_LOGIN_UNREADABLE_THERE_TEXT,
    );
    expect(client.seen.logins).toBe(0);
    expect(prompts).toEqual([]);
    expect(CLAUDE_LOGIN_UNREADABLE_THERE_TEXT).not.toMatch(/harness|keychain|cli|claude code/i);
  });

  // As on this computer (INF-2319): the row offers Sign in only once
  // Anthropic refused the saved sign-in.
  it("runs the pasted-code login over a sign-in it cannot read now, and counts it on Claude's word", async () => {
    const client = pasteClient();
    const store = accountDir("paste-unknown");
    const backend = new ClaudeAuthBackend({
      run: client.run,
      available: () => true,
      readStore: async () => ({ state: "unreadable" }),
      configDir: () => store,
      pasteCode: true,
    });
    const { relay } = pasting(async () => "good-code#s1");
    await signInAgain(store, backend, relay);
    expect(client.seen.logins).toBe(1);
    expect(client.seen.pasted).toBe("good-code#s1");
  });

  it("moves an account still on the terminal's login there into its own folder on its Sign in", async () => {
    const client = pasteClient();
    const store = accountDir("paste-move");
    writeFileSync(join(store, "credential"), "the-terminal-login");
    const backend = computer(store, client.run);
    const ref = { providerId: CLAUDE_PROVIDER_ID, accountId: "acct_p", dir: accountDir("pm") };
    expect(backend.binding(ref)).toEqual({ via: "default-login" });
    const { relay, prompts } = pasting(async () => "good-code#s1");

    await backend.login({ ...ref, type: "oauth", bridge: relay, again: true });

    expect(prompts).toEqual([expect.objectContaining({ kind: "manual_code" })]);
    expect(backend.binding(ref)).toEqual({ via: "own-folder", configDir: folderOf(store) });
    expect(readFileSync(join(store, "credential"), "utf8")).toBe("the-terminal-login");
  });

  it("says Claude's own words when the pasted code is refused, and leaves no login", async () => {
    const client = pasteClient();
    const store = accountDir("paste-bad");
    const { relay } = pasting(async () => "wrong-code");
    await expect(login(computer(store, client.run), relay)).rejects.toThrow(
      "Login failed: Invalid authorization code",
    );
    expect(existsSync(folderOf(store))).toBe(false);
  });

  it("says the sign-in there did not finish and what to try when Claude gives no reason", async () => {
    const client = pasteClient({ unreachable: true });
    const store = accountDir("paste-unreachable");
    const { relay } = pasting(async () => "good-code#s1");
    await expect(login(computer(store, client.run), relay)).rejects.toMatchObject({
      message: CLAUDE_LOGIN_UNFINISHED_THERE_TEXT,
    });
    expect(client.seen.pasted).toBe("good-code#s1");
    expect(existsSync(folderOf(store))).toBe(false);
    expect(CLAUDE_LOGIN_UNFINISHED_THERE_TEXT).not.toMatch(/harness|keychain/i);
    // The account signs in into its own folder there, which /login never reaches.
    expect(CLAUDE_LOGIN_UNFINISHED_THERE_TEXT).not.toMatch(/\/login/);
  });

  it("stops the client when the sign-in is stopped while it waits for the code", async () => {
    const client = pasteClient();
    const abort = new AbortController();
    const { relay } = pasting(
      () =>
        new Promise<string>((_resolve, reject) => {
          abort.signal.addEventListener("abort", () => reject(new Error("Sign in cancelled")));
        }),
    );
    const signingIn = login(computer(accountDir("paste-stop"), client.run), {
      ...relay,
      signal: abort.signal,
    });
    await vi.waitFor(() => expect(client.seen.logins).toBe(1));
    abort.abort();
    await expect(signingIn).rejects.toThrow("Sign in cancelled");
    expect(client.seen.pasted).toBeUndefined();
  });
});

describe("ClaudeAuthBackend on a computer that runs work: signing out the terminal login it made", () => {
  /**
   * Claude's client on a computer: the store names the Claude account its
   * login belongs to (`identity`, read back as the stamp's login), and
   * `auth logout` signs that login out.
   */
  function client() {
    const seen = { logouts: [] as string[], failLogout: false };
    const run: RunClaude = async (args, configDir) => {
      const marker = join(configDir, "credential");
      if (args[0] === "auth" && args[1] === "logout") {
        seen.logouts.push(configDir);
        if (!seen.failLogout) {
          writeFileSync(marker, "");
          rmSync(join(configDir, "identity"), { force: true });
        }
        return { code: 0, stdout: "", stderr: "" };
      }
      const loggedIn = existsSync(marker) && readFileSync(marker, "utf8").length > 0;
      return { code: loggedIn ? 0 : 1, stdout: JSON.stringify({ loggedIn }), stderr: "" };
    };
    return { run, seen };
  }

  const readStore = async (dir: string): Promise<ClaudeStoreRead> => {
    const read = await fakeStore(dir);
    if (read.state !== "present") return read;
    const identity = join(dir, "identity");
    return {
      ...read,
      identity: existsSync(identity) ? { accountUuid: readFileSync(identity, "utf8") } : {},
    };
  };

  function computer(store: string, run: RunClaude) {
    return new ClaudeAuthBackend({
      run,
      available: () => true,
      readStore,
      configDir: () => store,
      pasteCode: true,
    });
  }

  /** `store`'s terminal login, signed in as the Claude account `account`. */
  function terminalLogin(store: string, account: string) {
    writeFileSync(join(store, "credential"), "opaque-credential-written-by-the-client");
    writeFileSync(join(store, "identity"), account);
  }

  /**
   * The account's vault directory as a pasted-code sign-in left it before
   * accounts had folders there: a record that it made the login of the
   * Claude account `account`.
   */
  function madeEarlier(account = "account-a") {
    const dir = accountDir("made-vault");
    const { login } = claudeCredentialStamp({
      state: "present",
      auth: { accessToken: "opaque" },
      identity: { accountUuid: account },
    });
    writeFileSync(join(dir, MADE_LOGIN_FILE), JSON.stringify({ version: 1, login, at: 1 }));
    return { providerId: CLAUDE_PROVIDER_ID, accountId: "acct_c", dir };
  }

  const signedIn = async (store: string) => (await readStore(store)).state === "present";

  it("signs out the terminal login it made for an account when that account is signed out", async () => {
    const { run, seen } = client();
    const store = accountDir("made");
    terminalLogin(store, "account-a");

    expect(await computer(store, run).logout(madeEarlier())).toEqual({ login: "signed-out" });
    expect(seen.logouts).toEqual([store]);
    expect(await signedIn(store)).toBe(false);
  });

  it("signs out both an account's own folder and the terminal login it made before the account moved", async () => {
    const { run, seen } = client();
    const store = accountDir("made-moved");
    terminalLogin(store, "account-a");
    const ref = madeEarlier();
    const folder = join(dirname(store), ".claude-infinitary-c");
    mkdirSync(folder, { mode: 0o700 });
    writeFileSync(join(folder, "credential"), "this-accounts-own-login");
    writeFileSync(join(ref.dir, FOLDER_RECORD), JSON.stringify({ version: 1, configDir: folder }));

    expect(await computer(store, run).logout(ref)).toEqual({ login: "signed-out" });
    expect(seen.logouts).toEqual([store, folder]);
    expect(await signedIn(store)).toBe(false);
    expect(existsSync(folder)).toBe(false);
  });

  it("leaves a login that was there before it, and signs nothing out", async () => {
    const { run, seen } = client();
    const store = accountDir("adopted");
    terminalLogin(store, "account-a");
    const ref = { providerId: CLAUDE_PROVIDER_ID, accountId: "acct_c", dir: accountDir("v") };

    expect(await computer(store, run).logout(ref)).toEqual({ login: "kept" });
    expect(seen.logouts).toEqual([]);
    expect(await signedIn(store)).toBe(true);
  });

  it("leaves a login that took the place of the one it made", async () => {
    const { run, seen } = client();
    const store = accountDir("replaced");
    // The person signed in to Claude Code there with another account since.
    terminalLogin(store, "account-b");

    expect(await computer(store, run).logout(madeEarlier("account-a"))).toEqual({ login: "kept" });
    expect(seen.logouts).toEqual([]);
    expect(await signedIn(store)).toBe(true);
  });

  it("signs nothing out when it cannot tell whose login is there", async () => {
    const { run, seen } = client();
    const store = accountDir("unknown");
    writeFileSync(join(store, "credential"), "opaque-credential-written-by-the-client");

    expect(await computer(store, run).logout(madeEarlier())).toEqual({ login: "not-signed-out" });
    expect(seen.logouts).toEqual([]);
    expect(await signedIn(store)).toBe(true);
  });

  it("says it could not when the client leaves the login signed in", async () => {
    const { run, seen } = client();
    const store = accountDir("stuck");
    terminalLogin(store, "account-a");
    seen.failLogout = true;

    expect(await computer(store, run).logout(madeEarlier())).toEqual({ login: "not-signed-out" });
    expect(seen.logouts).toEqual([store]);
  });

  it("reads a login already signed out by hand as signed out, and runs nothing", async () => {
    const { run, seen } = client();
    const store = accountDir("gone");
    writeFileSync(join(store, "credential"), "");

    expect(await computer(store, run).logout(madeEarlier())).toEqual({ login: "signed-out" });
    expect(seen.logouts).toEqual([]);
  });

  it("signs out, by its record alone, a login it made once that account's folder is gone", async () => {
    const { run, seen } = client();
    const store = accountDir("record");
    terminalLogin(store, "account-a");
    const ref = madeEarlier();
    const kept = join(accountDir("kept"), "claude-login.json");
    renameSync(join(ref.dir, MADE_LOGIN_FILE), kept);

    expect(await computer(store, run).signOutMadeLogin(kept)).toBe("signed-out");
    expect(seen.logouts).toEqual([store]);
  });
});
