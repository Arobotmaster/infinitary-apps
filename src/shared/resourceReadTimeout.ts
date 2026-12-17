/**
 * How long one read of a computer's resources may take. It stands apart from
 * `resources.ts`, which imports the whole message catalog through `load.ts`:
 * an e2e run's teardown reads the programs left in its folders through
 * `src/core/placed/folderHolders.ts`, Playwright compiles everything that
 * reaches, and on a cold cache, as on a fresh check machine, compiling the
 * catalog took most of a short run's time.
 */
export const RESOURCE_READ_TIMEOUT_MS = 5_000;
