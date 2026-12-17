import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { _electron as electron, type FullConfig } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startComputerAccounts } from "../src/core/helper/accounts";
import { runGrokImage } from "../src/core/image/grokImage";
import { startCore } from "../src/core/index";
import { catalogRefreshesSettled, createModelRuntime } from "../src/core/pi/modelRuntime";
import type { ModelRuntime } from "../src/core/pi/types";
import { QUOTA_PROVIDERS } from "../src/core/quota/auth";
import { BEDROCK_PROVIDER_ID, GROK_PROVIDER_ID, PROVIDER_CATALOG } from "../src/shared/providers";
import {
  seedAccountAuth,
  seedAccountRegistry,
  seedAccountStore,
  seedMockModelCatalog,
} from "./e2e/accountFixtures";
import { CLOSED_ORIGIN, CLOSED_PROVIDERS_ENV, closedProvidersScript } from "./e2e/closedProviders";
import globalSetup from "./e2e/globalSetup";
import { launchApp } from "./e2e/launch";
import { fakeHost } from "./helpers/bootedCore";
import { scratchDir } from "./helpers/scratchDirs";

vi.mock("../src/core/utilityQos", async (importOriginal) =>
  (await import("./helpers/unclampedQos")).unclampedQos(importOriginal),
);
// What the journey runner's setup takes from this computer: a place in its
// load line, its microphone and the run's private TMPDIR.
vi.mock("../scripts/heavy-run-place", () => ({
  takeHeavyRunPlace: async () => ({ close: () => {} }),
}));
vi.mock("./e2e/micPreflight", () => ({ checkMicrophone: async () => {} }));
vi.mock("./helpers/runTempRoot", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./helpers/runTempRoot")>()),
  openRunTempRoot: async () => ({ root: "" }),
}));

/**
 * INF-14138 and INF-14148: in a run the hermetic launcher prepares, a turn on
 * a made-up sign-in of any Pi provider the app offers (Amazon Bedrock keeps
 * its own stand-in), a Grok picture and an allowance read ask a port nothing
 * listens on, never the provider. A journey whose models.json names its own
 * stand-in gets the turn there, except a Copilot subscription's, whose own
 * token names its address. Every case is run: each kind of launch, what its
 * models.json says of each provider, each sign-in the provider takes and
 * each model it lists, through the runtime the first mate's and the crew's
 * sessions take from the account (`vault.runtimeFor`).
 *
 * The launcher itself prepares each run: `launchApp` up to the start of
 * Electron, with the script a packaged launch's entry runs before the app,
 * and the journey runner's setup for the helper a spec runs in its own
 * process. The app's side is `src/core/pi/providerAddress.ts` and the
 * helper's allowance in `src/core/helper/accounts.ts`.
 */

const OWN_ORIGIN = "http://127.0.0.1:40999";

/**
 * Pi's own providers, from a runtime the app builds before any run names a
 * stand-in origin, for what each takes as a sign-in, lists and names as its
 * address. Its catalog refresh asks the closed port, never pi.dev.
 */
const piStore = scratchDir("infinitary-provider-addresses-pi-");
const piRuntime = await createModelRuntime({
  authPath: join(piStore, "auth.json"),
  modelsPath: join(piStore, "models.json"),
  catalogBaseUrl: CLOSED_ORIGIN,
});
type PiProvider = NonNullable<ReturnType<ModelRuntime["getProvider"]>>;
type PiCredential = Parameters<NonNullable<PiProvider["auth"]["oauth"]>["toAuth"]>[0];

const PROVIDERS = PROVIDER_CATALOG.filter(
  (entry) => entry.backend === "pi" && entry.id !== BEDROCK_PROVIDER_ID,
).map((entry) => {
  const pi = piRuntime.getProvider(entry.id);
  if (!pi) throw new Error(`Pi has no provider ${entry.id}.`);
  return { id: entry.id, pi };
});
const PI = new Map(PROVIDERS.map(({ id, pi }) => [id, pi]));

/** A made-up token in the shape the provider's own sign-in gives. */
function madeUpAccess(providerId: string, secret: string): string {
  // Codex reads the account from its token's claims before it asks anything.
  if (providerId === "openai-codex") {
    const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const claims = { "https://api.openai.com/auth": { chatgpt_account_id: secret } };
    return `${part({ alg: "none" })}.${part(claims)}.made-up`;
  }
  // Copilot's names the address its turns go to.
  if (providerId === "github-copilot")
    return `tid=${secret};exp=4000000000;proxy-ep=proxy.individual.githubcopilot.com`;
  return secret;
}

/**
 * One made-up sign-in of each kind each provider takes, each with a secret
 * of its own, so a request is the account's own when it carries that secret.
 */
const SIGN_INS = PROVIDERS.flatMap(({ id, pi }) => [
  ...(pi.auth.oauth
    ? [
        {
          provider: id,
          signIn: "subscription",
          accountId: `${id}-subscription`,
          kind: "subscription_oauth",
          secret: `made-up-${id}-subscription`,
          entry: {
            type: "oauth" as const,
            access: madeUpAccess(id, `made-up-${id}-subscription`),
            // Copilot's allowance is read with the GitHub sign-in its token came from.
            refresh: `made-up-${id}-subscription-refresh`,
            expires: Date.now() + 30 * 86_400_000,
          },
        },
      ]
    : []),
  ...(pi.auth.apiKey
    ? [
        {
          provider: id,
          signIn: "key",
          accountId: `${id}-key`,
          kind: "api_key",
          secret: `made-up-${id}-key`,
          entry: { type: "api_key" as const, key: `made-up-${id}-key` },
        },
      ]
    : []),
]);

function seedSignIns(dataDir: string): void {
  for (const { provider, accountId, entry } of SIGN_INS) {
    seedAccountStore(dataDir, provider, accountId);
    seedAccountAuth(dataDir, provider, accountId, { [provider]: entry });
  }
  seedAccountRegistry(
    dataDir,
    SIGN_INS.map(({ provider, accountId, kind, signIn }) => ({
      id: accountId,
      providerId: provider,
      kind,
      label: signIn,
      enabled: true,
      createdAt: 1,
    })),
  );
}

/**
 * What a journey's models.json says of every provider: an address of its own,
 * or a model of its own and no address.
 */
const OWN_ADDRESS = JSON.stringify({
  providers: Object.fromEntries(PROVIDERS.map(({ id }) => [id, { baseUrl: `${OWN_ORIGIN}/v1` }])),
});
const OWN_MODEL = JSON.stringify({
  providers: Object.fromEntries(
    PROVIDERS.map(({ id }) => [id, { models: [{ id: `${id}-of-a-journey` }] }]),
  ),
});

type Asked = { url: string; carries: (secret: string) => boolean };

/**
 * Every request the app makes in a launch case, held here and refused as a
 * provider refuses a made-up sign-in.
 */
const asked: Asked[] = [];

const originOf = (url: string) => new URL(url.replace(/^ws(s?):/u, "http$1:")).origin;
const pathOf = (url: string) => new URL(url.replace(/^ws(s?):/u, "http$1:")).pathname;

/**
 * The paths of what a launch reads beside a turn (an allowance, Grok's key,
 * a sign-in's own model list), at the provider or the closed port alike.
 */
const SIDE_READS = new Set(
  Object.entries(CLOSED_PROVIDERS_ENV)
    .filter(([name]) => name !== "INFINITARY_PROVIDER_ORIGIN")
    .map(([, url]) => pathOf(url)),
);
const ALLOWANCE_READS = new Set(
  Object.entries(CLOSED_PROVIDERS_ENV)
    .filter(([name]) => name.endsWith("_USAGE_URL") || name === "INFINITARY_GROK_KEY_URL")
    .map(([, url]) => pathOf(url)),
);

function record(url: string, headers: HeadersInit | undefined): void {
  // A key may ride the address itself, as Google's API takes one.
  const values = [url, ...new Headers(headers).values()];
  asked.push({ url, carries: (secret) => values.some((value) => value.includes(secret)) });
}

/** A socket that never opens, as one to a closed port. */
class HeldSocket extends EventTarget {
  readonly readyState = 3;
  constructor(url: string | URL, options?: { headers?: Record<string, string> }) {
    super();
    record(String(url), options?.headers);
    setTimeout(() => this.dispatchEvent(new Event("error")), 0);
  }
  close(): void {}
}

function holdEveryRequest(): void {
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    if (input instanceof Request) record(input.url, input.headers);
    else record(String(input), init?.headers);
    return Response.json({ error: "Incorrect API key provided." }, { status: 400 });
  });
  vi.stubGlobal("WebSocket", HeldSocket);
}

type Run = {
  runtimeFor: (accountId: string) => Promise<ModelRuntime>;
  readAllowance: () => Promise<unknown>;
  stop: () => Promise<void>;
};

const ownEnv = { ...process.env };

/** Runs what follows in `env` alone, as a process of its own would. */
function takeEnv(env: NodeJS.ProcessEnv): void {
  for (const name of Object.keys(process.env)) delete process.env[name];
  Object.assign(process.env, env);
}

/**
 * The app `launchApp` would start: its folder and environment as prepared,
 * and a packaged entry's script.
 */
async function launchedCore(packaged: boolean, models: string | undefined): Promise<Run> {
  const userDataDir = scratchDir("infinitary-provider-addresses-");
  seedSignIns(userDataDir);
  if (models) seedMockModelCatalog(userDataDir, models);
  // A built checkout as `builtAppDir` reads one: the app itself never starts.
  const checkout = scratchDir("infinitary-provider-addresses-checkout-");
  mkdirSync(join(checkout, "out", "main"), { recursive: true });
  writeFileSync(join(checkout, "out", "main", "index.js"), "");
  const started = vi.spyOn(electron, "launch").mockRejectedValue(new Error("held by the test"));
  const here = process.cwd();
  process.chdir(checkout);
  try {
    await expect(launchApp({ userDataDir, packaged })).rejects.toThrow("held by the test");
  } finally {
    process.chdir(here);
  }
  const env = started.mock.calls[0]?.[0]?.env;
  started.mockRestore();
  if (!env) throw new Error("The launcher named no environment.");
  takeEnv(env);
  // What the packaged entry runs in the app's process before the app loads.
  if (packaged) new Function(closedProvidersScript())();
  const core = await startCore(fakeHost(userDataDir, packaged).host);
  return {
    runtimeFor: (id) => core.services.vault.runtimeFor(id),
    readAllowance: () => core.services.quota.refresh("demand"),
    stop: async () => {
      await core.dispose();
      await core.services.workspace.poolSettled();
      await core.services.workspace.deletionsSettled();
    },
  };
}

/** A work computer's helper in a spec's own process, which `launchApp` never starts. */
async function helperInSpec(models: string | undefined): Promise<Run> {
  const dataDir = scratchDir("infinitary-provider-addresses-helper-");
  seedSignIns(dataDir);
  if (models) {
    const path = join(dataDir, "pi-base", "models.json");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, models);
  }
  await globalSetup({
    configFile: join(scratchDir("infinitary-provider-addresses-run-"), "playwright.config.ts"),
    workers: 1,
  } as FullConfig);
  const accounts = await startComputerAccounts({
    dataDir,
    onAllowance: () => {},
    claude: { configDir: () => join(dataDir, "no-claude") },
    clock: false,
  });
  return {
    runtimeFor: (id) => accounts.vault.runtimeFor(id),
    readAllowance: () => accounts.readAllowance("demand"),
    stop: async () => accounts.close(),
  };
}

const LAUNCHES = [
  { launch: "an ordinary launch", start: (models?: string) => launchedCore(false, models) },
  { launch: "a packaged launch", start: (models?: string) => launchedCore(true, models) },
  { launch: "a helper in the spec's own process", start: helperInSpec },
];

const CASES = LAUNCHES.flatMap((launch) => [
  { ...launch, names: "no stand-in", models: undefined, own: false },
  { ...launch, names: "a model of its own and no address", models: OWN_MODEL, own: false },
  { ...launch, names: "a stand-in of its own", models: OWN_ADDRESS, own: true },
]);

/**
 * Whether Pi sends the sign-in's turns to an address its own token names
 * (Copilot's), which wins over models.json in Pi, so the journey's address
 * never reaches it.
 */
async function namesItsOwnAddress(provider: string, entry: { type: string }): Promise<boolean> {
  const oauth = PI.get(provider)?.auth.oauth;
  if (entry.type !== "oauth" || !oauth) return false;
  return (await oauth.toAuth(entry as PiCredential)).baseUrl !== undefined;
}

describe.each(CASES)("$launch that names $names", ({ start, models, own }) => {
  let run: Run | undefined;

  beforeAll(async () => {
    // Every request of the app stops here, so a broken launcher still sends
    // nothing to a provider.
    holdEveryRequest();
    run = await start(models);
  }, 120_000);

  afterAll(async () => {
    await run?.stop();
    await catalogRefreshesSettled();
    vi.unstubAllGlobals();
    takeEnv(ownEnv);
    asked.length = 0;
  }, 60_000);

  // Counts every allowance read the case has asked, the launch's first one
  // included, which this read may join while it runs.
  it("asks the closed port for every seeded sign-in's allowance", async () => {
    await run?.readAllowance();

    const reads = asked.filter(({ url }) => ALLOWANCE_READS.has(pathOf(url)));
    const read = SIGN_INS.filter(({ secret }) => reads.some((request) => request.carries(secret)));
    const sensed = QUOTA_PROVIDERS.filter((entry) => entry.sensed).map((entry) => entry.piId);
    expect(new Set(read.map(({ provider }) => provider))).toEqual(
      new Set(PROVIDERS.map(({ id }) => id).filter((id) => sensed.includes(id))),
    );
    expect(new Set(reads.map(({ url }) => originOf(url)))).toEqual(new Set([CLOSED_ORIGIN]));
  });

  it.each(SIGN_INS)(
    "asks there for every $provider model's turn on a made-up $signIn",
    async ({ provider, accountId, secret, entry }) => {
      const runtime = await run?.runtimeFor(accountId);
      const listed = runtime?.getModels(provider) ?? [];
      const stock = PI.get(provider)?.getModels() ?? [];
      expect(listed.map((model) => model.id)).toEqual(
        expect.arrayContaining([
          ...stock.map((model) => model.id),
          ...(models === OWN_MODEL ? [`${provider}-of-a-journey`] : []),
        ]),
      );
      const there =
        own && !(await namesItsOwnAddress(provider, entry)) ? OWN_ORIGIN : CLOSED_ORIGIN;

      for (const { id } of listed) {
        const from = asked.length;
        const model = runtime?.getModel(provider, id);
        if (!model) throw new Error(`${id} is listed and not served.`);
        await runtime
          ?.streamSimple(model, {
            messages: [{ role: "user", content: "hello there", timestamp: Date.now() }],
          })
          .result();

        const turn = asked
          .slice(from)
          .filter((request) => request.carries(secret) && !SIDE_READS.has(pathOf(request.url)));
        expect(turn.length, id).toBeGreaterThan(0);
        expect(new Set(turn.map(({ url }) => originOf(url))), id).toEqual(new Set([there]));
      }
    },
    60_000,
  );

  // A picture is the app's own request, not Pi's: it reads no models.json,
  // so a journey's own address never moves it.
  it("asks the closed port for a crew turn's Grok picture", async () => {
    const runtime = await run?.runtimeFor(`${GROK_PROVIDER_ID}-subscription`);
    if (!runtime) throw new Error("The launch holds no Grok subscription.");
    const from = asked.length;

    await runGrokImage({ runtime }, { prompt: "A fox in snow", references: [], size: "auto" });

    const pictures = asked.slice(from).filter(({ url }) => url.includes("/images/"));
    expect(pictures.map(({ url }) => originOf(url))).toEqual([CLOSED_ORIGIN]);
  });

  // Whatever else the launch asked with a made-up sign-in as it started and
  // ran the cases above, such as a sign-in's own model list.
  it("sends no made-up sign-in anywhere else", () => {
    const carried = asked.filter((request) =>
      SIGN_INS.some(({ secret }) => request.carries(secret)),
    );

    expect(carried.length).toBeGreaterThan(0);
    for (const { url } of carried)
      expect([CLOSED_ORIGIN, ...(own ? [OWN_ORIGIN] : [])], url).toContain(originOf(url));
  });
});
