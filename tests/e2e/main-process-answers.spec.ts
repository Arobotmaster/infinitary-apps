import type { AsyncLocalStorage } from "node:async_hooks";
import { expect, test } from "@playwright/test";
import { launchApp } from "./launch";
import { launchSecrets } from "./secretsHarness";

const BUSY_TURNS = "infinitary.e2e.busyTurns";
const READS = 40;

type WindowRequestsGlobal = typeof globalThis & {
  windowRequests: { store: AsyncLocalStorage<string>; running: boolean };
};

/**
 * Intent: a read in the app's main process keeps its answer through a garbage
 * collection there (INF-12509). A batch's hosted Mac lost one in
 * task-browser-copy.spec.ts with "Resulting promise was garbage collected":
 * Electron's V8 inspector held the read's result only weakly until the
 * main-process turn it interrupted ended, and a full collection in that turn
 * freed it (docs/e2e-contracts.md, "A probe in the main process").
 *
 * Each turn here stays busy for 20 of every 25 ms and ends with a full
 * collection, so most reads arrive during a turn and meet a collection before
 * it ends: forty reads all answered only when every answer is kept.
 */
test("a read in the main process keeps its answer through a garbage collection", async () => {
  const launched = await launchApp();
  try {
    await launched.app.evaluate((_electron, key) => {
      process.getBuiltinModule("node:v8").setFlagsFromString("--expose-gc");
      const collect = process.getBuiltinModule("node:vm").runInNewContext("gc") as () => void;
      (globalThis as Record<symbol, unknown>)[Symbol.for(key)] = setInterval(() => {
        const end = Date.now() + 20;
        while (Date.now() < end) {}
        collect();
      }, 25);
    }, BUSY_TURNS);

    const answers: number[] = [];
    for (let read = 0; read < READS; read++)
      answers.push(await launched.app.evaluate((_electron, sent) => sent, read));
    expect(answers).toEqual(Array.from({ length: READS }, (_, read) => read));

    await launched.app.evaluate((_electron, key) => {
      clearInterval((globalThis as Record<symbol, NodeJS.Timeout>)[Symbol.for(key)]);
    }, BUSY_TURNS);
  } finally {
    await launched.close();
  }
});

/**
 * Intent: a read in a Secrets journey's main process runs in the first mate
 * computer's own async context, never in the request it interrupts
 * (INF-14054). A merge batch's Linux run failed
 * secrets-window-uses.spec.ts when the first mate's own Secrets view, read
 * while that computer answered a paired window's request, named the window's
 * Delete history question: the inspector ran the read inside that request's
 * AsyncLocalStorage store, which `askingWindow()` reads
 * (docs/e2e-contracts.md, "A probe in the main process").
 *
 * The app's own store answers only inside a real request, so a store of the
 * test's own stands in for it: each turn here stays inside it for 20 ms, back
 * to back, so nearly every read arrives inside it. Forty reads see no store
 * only when each runs in the context `launchSecrets`'s entry took before the
 * app started.
 */
test("a read in a Secrets journey's main process runs outside the request it interrupts", async () => {
  const launched = await launchSecrets();
  try {
    await launched.app.evaluate(() => {
      const { AsyncLocalStorage } = process.getBuiltinModule("node:async_hooks");
      const requests = { store: new AsyncLocalStorage<string>(), running: true };
      (globalThis as WindowRequestsGlobal).windowRequests = requests;
      const turn = () => {
        if (!requests.running) return;
        requests.store.run("paired window", () => {
          const end = Date.now() + 20;
          while (Date.now() < end) {}
        });
        setImmediate(turn);
      };
      setImmediate(turn);
    });

    const seen: (string | null)[] = [];
    for (let read = 0; read < READS; read++)
      seen.push(
        await launched.app.evaluate(
          () => (globalThis as WindowRequestsGlobal).windowRequests.store.getStore() ?? null,
        ),
      );
    expect(seen).toEqual(Array.from({ length: READS }, () => null));

    await launched.app.evaluate(() => {
      (globalThis as WindowRequestsGlobal).windowRequests.running = false;
    });
  } finally {
    await launched.close();
  }
});
