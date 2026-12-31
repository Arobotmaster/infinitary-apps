import type { GithubGatewayService } from "../orchestrator/githubGateway";
import type { Ticker } from "../orchestrator/ticker";
import type { AppPaths } from "../paths";
import type { ShareHost } from "./shareCommand";
import { SharedCopies, type SharedCopiesParts } from "./sharedCopies";
import { SharedCopyStore } from "./sharedCopyStore";

const READ_EVERY_MS = 60 * 60 * 1000;

/**
 * Which listing each of the captain's items is linked to, and which copy is
 * ahead (docs/listing-share.md, "Linked copies"), told of each share sent and
 * known to each share drafted. The public list is held by the plugins, which
 * start later, so a read before `start` has none yet.
 */
export function homeSharedCopies({
  db,
  paths,
  shareHost,
  githubGateway,
  tasks,
  ticker,
}: {
  db: ConstructorParameters<typeof SharedCopyStore>[0];
  paths: Pick<AppPaths, "personalWorkspaceDir" | "personalCacheDir">;
  shareHost: ShareHost;
  githubGateway: Pick<GithubGatewayService, "shareSent">;
  tasks: SharedCopiesParts["tasks"];
  ticker: Pick<Ticker, "now" | "register">;
}): {
  sharedCopies: SharedCopies;
  start: (listings: Pick<SharedCopiesParts, "held" | "facts">) => void;
} {
  let listed: Pick<SharedCopiesParts, "held" | "facts"> = {
    held: async () => null,
    facts: async () => ({ adds: null, of: () => ({}) }),
  };
  const sharedCopies = new SharedCopies({
    store: new SharedCopyStore(db),
    workspaceDir: paths.personalWorkspaceDir,
    scratchDir: paths.personalCacheDir,
    items: shareHost.items,
    login: shareHost.login,
    github: shareHost.github,
    held: () => listed.held(),
    facts: () => listed.facts(),
    tasks,
    now: ticker.now,
  });
  githubGateway.shareSent = (share, at) => sharedCopies.sent(share, at);
  shareHost.copies = sharedCopies;
  shareHost.listed = () => listed.held();
  const read = () =>
    sharedCopies
      .refreshDaily()
      .catch((error: unknown) => console.warn("[infinitary] shared copies were not read:", error));
  return {
    sharedCopies,
    start: (listings) => {
      listed = listings;
      void sharedCopies
        .fill()
        .catch((error: unknown) =>
          console.warn("[infinitary] shared copies were not linked:", error),
        )
        .then(read);
      // Hourly, so a computer that slept reads within the hour; each shared copy is asked about once a day.
      ticker.register("shared-copies", READ_EVERY_MS, read);
    },
  };
}
