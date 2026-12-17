import type { Provider } from "@earendil-works/pi-ai";

/**
 * The origin every address of a model provider moves to when a run names
 * one: an unpackaged run's `INFINITARY_PROVIDER_ORIGIN` (`standIns.ts`). A
 * journey's made-up sign-in is a real sign-in to the app, so without it the
 * first mate and the crew send that sign-in and their words to Codex, Grok,
 * Kimi, Copilot, OpenRouter or OpenCode Go (INF-14138).
 */
let standIn: string | undefined;

/**
 * Moves every runtime made from now on, and every Grok picture, to `origin`,
 * or keeps the providers' own addresses without one.
 */
export function standInProviders(origin: string | undefined): void {
  standIn = origin === undefined ? undefined : new URL(origin).origin;
}

/**
 * `url` at the stand-in origin with its own path, so a stand-in can tell
 * one provider's request from another's. The text after the origin is kept
 * as written: `new URL` would add a slash to a bare origin, such as Copilot's
 * address, and Pi joins its paths onto that text.
 */
export function atStandIn(url: string): string {
  if (standIn === undefined) return url;
  return `${standIn}${url.slice(new URL(url).origin.length)}`;
}

/**
 * Pi sends a turn to the address its model names, and a sign-in whose own
 * token names one, as Copilot's does, sends it there instead; so both move.
 * Pi lays the app's models.json over this provider afterwards, so a journey
 * whose models.json gives a provider an address of its own keeps it, except
 * where a sign-in's own address wins over models.json in Pi.
 */
export function atProviderStandIn(stock: Provider): Provider {
  if (standIn === undefined) return stock;
  const there = <M extends { baseUrl: string }>(models: readonly M[]) =>
    models.map((model) => ({ ...model, baseUrl: atStandIn(model.baseUrl) }));
  const all = stock.getAllModels?.bind(stock);
  const oauth = stock.auth.oauth;
  return {
    ...stock,
    // Pi asks a provider's own address for its model list, such as OpenRouter's.
    ...(stock.baseUrl ? { baseUrl: atStandIn(stock.baseUrl) } : {}),
    auth: {
      ...stock.auth,
      ...(oauth
        ? {
            oauth: {
              ...oauth,
              toAuth: async (credential) => {
                const auth = await oauth.toAuth(credential);
                return auth.baseUrl ? { ...auth, baseUrl: atStandIn(auth.baseUrl) } : auth;
              },
            },
          }
        : {}),
    },
    getModels: () => there(stock.getModels()),
    // The list Pi reads in place of the one above once models.json says
    // anything of the provider, an address or not.
    ...(all ? { getAllModels: () => there(all()) } : {}),
  };
}
