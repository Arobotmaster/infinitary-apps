import type { AccountView } from "@shared/accounts";
import * as m from "@shared/i18n/messages.generated";
import { type AuthNotice, type AuthPromptView, catalogEntry } from "@shared/providers";
import type { SignInView } from "./signInFlow";

/**
 * The sign-in the person started, owned here rather than in the mounted
 * tab. Leaving Intelligence and coming back used to forget that a Claude
 * sign-in was still running, and a second click started another one.
 */

const accountUseQuestions = new Set<string>();

export function pendingAccountUseQuestions(): ReadonlySet<string> {
  return new Set(accountUseQuestions);
}

export function dismissAccountUseQuestion(id: string): void {
  if (accountUseQuestions.delete(id)) emit();
}

export async function addWithAccountUseQuestion(add: () => Promise<AccountView>) {
  const [existing, devices] = await Promise.all([
    window.infinitary.accounts.list().catch(() => []),
    window.infinitary.devices.signIns().catch(() => []),
  ]);
  const added = await add();
  if (
    existing.some((account) => account.connected && account.id !== added.id) ||
    devices.some((device) => device.signIns?.accounts.some((account) => account.connected))
  ) {
    accountUseQuestions.add(added.id);
    emit();
  }
  return added;
}

const flights = new Map<string, Promise<unknown>>();
/**
 * How long an add may go with no step of its sign-in (a notice or a
 * prompt) before it ends in words. Every provider's first step comes within
 * seconds; a Windows welcome screen once stayed on "Connecting Claude" for
 * hours with nothing to press.
 */
export const FIRST_STEP_MS = 60_000;
/** Each running add's end before its first step: the person's Cancel, or the limit. */
const waitingForStep = new Map<string, (error: Error) => void>();

/** The add ended because nothing of its sign-in came back in time. */
export class SignInNoAnswer extends Error {
  constructor(readonly providerId: string) {
    super(m.accountsSignInNoAnswer({ name: catalogEntry(providerId)?.name ?? providerId }));
    this.name = "SignInNoAnswer";
  }
}
let notice: AuthNotice | null = null;
let prompt: AuthPromptView | null = null;
/** The latest notice of each provider's last sign-in, kept after it ends to say how it ended. */
const lastNotices = new Map<string, AuthNotice>();
const listeners = new Set<() => void>();
let listening = false;

function emit(): void {
  for (const listener of listeners) listener();
}

function ensure(): void {
  if (listening) return;
  if (typeof window === "undefined" || !window.infinitary?.auth) return;
  listening = true;
  window.infinitary.auth.onNotice((incoming) => {
    lastNotices.set(incoming.providerId, incoming);
    waitingForStep.delete(incoming.providerId);
    if (flights.size === 0) return;
    notice = incoming;
    emit();
  });
  window.infinitary.devices.onSignIn(({ askUseOn, step, deviceId }) => {
    if (!askUseOn || step.kind !== "ended" || step.outcome !== "signed-in" || !step.accountId)
      return;
    accountUseQuestions.add(`${step.accountId}@${deviceId}`);
    emit();
  });
  window.infinitary.auth.onPrompt((incoming) => {
    waitingForStep.delete(incoming.providerId);
    if (flights.size === 0) return;
    prompt = incoming;
    emit();
  });
}

/**
 * The add still running, in the one shape every sign-in step draws, with
 * the notice and prompt it already sent; null while none runs.
 */
export function runningAdd(): SignInView | null {
  ensure();
  const providerId: string | undefined = flights.keys().next().value;
  if (providerId === undefined) return null;
  const accountId = prompt?.accountId ?? notice?.accountId;
  return {
    key: `${providerId}:${prompt?.promptId ?? ""}`,
    providerId,
    ...(accountId ? { accountId } : {}),
    ...(notice ? { notice } : {}),
    ...(prompt ? { prompt } : {}),
  };
}

/**
 * The person answered the prompt: a tab that comes back must not draw it
 * again beside the next step (INF-838).
 */
export function answeredSignInPrompt(promptId: string): void {
  if (prompt?.promptId !== promptId) return;
  prompt = null;
  emit();
}

/** The last notice `providerId`'s latest sign-in sent, after it ended too. */
export function lastSignInNotice(providerId: string): AuthNotice | null {
  ensure();
  return lastNotices.get(providerId) ?? null;
}

/** A sign-in of `providerId` starts that is not an add (Sign in again): its old notice is gone. */
export function forgetSignInNotice(providerId: string): void {
  lastNotices.delete(providerId);
}

export function subscribeSignInFlight(listener: () => void): () => void {
  ensure();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Start `work` for `providerId`, or join the one already running. A second
 * click does not open a second sign-in.
 */
export function runAccountAdd<T>(providerId: string, work: () => Promise<T>): Promise<T> {
  ensure();
  const existing = flights.get(providerId);
  if (existing) return existing as Promise<T>;
  // Record the flight before work starts, so a notice it sends on the
  // first tick is kept for a tab that comes back.
  let start!: () => void;
  let end!: (error: Error) => void;
  const promise = new Promise<T>((resolve, reject) => {
    start = () => {
      work().then(resolve, reject);
    };
    end = reject;
  });
  flights.set(providerId, promise);
  lastNotices.delete(providerId);
  // Until its first step the add can wait on anything, the home's answer
  // included: the limit ends it here, whatever holds it, and asks the home
  // to stop what may still run.
  waitingForStep.set(providerId, end);
  const limit = setTimeout(() => {
    if (!waitingForStep.delete(providerId)) return;
    end(new SignInNoAnswer(providerId));
    void window.infinitary.auth.cancel().catch(() => {});
  }, FIRST_STEP_MS);
  emit();
  start();
  // The flight only needs to know the add ended; its caller reads how from
  // the promise it is handed. Ending on both outcomes, rather than through
  // `finally`, leaves no second promise to carry a refusal nobody catches.
  const ended = () => {
    clearTimeout(limit);
    if (waitingForStep.get(providerId) === end) waitingForStep.delete(providerId);
    if (flights.get(providerId) !== promise) return;
    flights.delete(providerId);
    if (flights.size === 0) {
      notice = null;
      prompt = null;
    }
    emit();
  };
  promise.then(ended, ended);
  return promise;
}

/**
 * The person's Cancel before the add's first step: it ends here at once,
 * since the home may not have started it yet and so has nothing to stop.
 * After the first step the sign-in's own Cancel stops it at the home.
 */
export function abandonAccountAdd(providerId: string): void {
  const end = waitingForStep.get(providerId);
  if (!end) return;
  waitingForStep.delete(providerId);
  end(new Error("Sign in cancelled"));
}
