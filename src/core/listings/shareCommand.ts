import { randomBytes, randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { basename, isAbsolute, join, resolve } from "node:path";
import {
  type DraftListing,
  SHARE_COMMAND,
  type ShareAskFacts,
  type ShareItem,
  shareVersion,
} from "@shared/listingShare";
import type { Listing } from "@shared/listings";
import { fencedAnswer } from "@shared/outsideData";
import type { WriteAskOutcome } from "@shared/writeAsk";
import { isRegistryComment } from "../../../scripts/registry/rules.mjs";
import { copyPlainTree } from "../plugins/pluginSource";
import { type HeldChange, heldLines, keptInDraft } from "./keptChanges";
import { type PanelPreviewer, savePanelPreviews } from "./panelPreview";
import { checkShare, refusalLines } from "./shareCheck";
import {
  type Drafted,
  type DraftHost,
  type DraftInput,
  draftShare,
  draftWithdrawal,
  itemIn,
} from "./shareDraft";
import type { SharedCopies } from "./sharedCopies";
import { type KeptChange, keptId } from "./sharedCopyStore";
import type { ShareGitHub } from "./shareGitHub";
import { listingBranch } from "./sharePublish";
import { textAt } from "./shareTree";

/**
 * What `infinitary-share-axi` reaches for one task (docs/listing-share.md;
 * docs/axi-commands.md, "The share command"): the check, a draft kept for
 * the captain's click, what became of it on GitHub, and finishing a share
 * that stopped after that click. Only the click publishes anything.
 */

export type ShareAnswer = {
  text?: string;
  data?: Record<string, unknown>;
  refused?: "invalid" | "refused";
};

export type TaskShare = {
  items(): Promise<ShareAnswer>;
  check(input: { folder: string; meantPublic: readonly string[] }): Promise<ShareAnswer>;
  draft(input: DraftInput): Promise<ShareAnswer>;
  withdraw(input: { id: string }): Promise<ShareAnswer>;
  status(input: { id?: string }): Promise<ShareAnswer>;
  finish(): Promise<ShareAnswer>;
};

/** A share kept on a task, and where the click left it. */
export type HeldShare = {
  ask: { id: string; share?: ShareAskFacts; sentAt?: number; outcome?: WriteAskOutcome };
  stopped: boolean;
  running: boolean;
};

export type ShareHost = Omit<DraftHost, "github"> & {
  /** The github.com sign-in's own calls; absent while no account is signed in. */
  github: () => ShareGitHub | undefined;
  /** That sign-in's login, which a share makes public on purpose; read from the app's record, never GitHub. */
  login: () => string | undefined;
  /** The panels and runbooks in the person's own workspace, with their folders. */
  items: () => Promise<(ShareItem & { name: string; folder: string })[]>;
  /** Draws a panel from made-up answers; undefined where this computer opens no window. */
  drawPreview?: PanelPreviewer | undefined;
  /** The app's own folder for one task's drafts. */
  root: (taskId: string) => string;
  /** The app's copy of a picture, as a card names it; undefined for one it cannot draw. */
  keepPicture: (taskId: string, file: string) => string | undefined;
  /** Keeps the share for the captain's click; answers the ask's id. */
  keep: (taskId: string, share: ShareAskFacts) => string;
  shareOf: (taskId: string) => HeldShare | undefined;
  /** The captain's items linked to what they already shared. */
  copies?: Pick<SharedCopies, "drafting" | "linkedShare">;
  /** The public list as last read, asking for nothing. */
  listed?: () => Promise<readonly Listing[] | null>;
  finish: (taskId: string) => Promise<{ outcome: WriteAskOutcome; answer?: string } | undefined>;
};

const FENCE_BYTES = 8;

// i18n-exempt: the share command's answers are read by a crewmate, in English
const SAY = {
  folder: "Name the folder by its full path with --folder.",
  signIn: `No GitHub account is signed in, and a share is published from the captain's own. Ask on a card with one action whose effect is {"kind":"open","target":"projects","sign_in":"github.com"} beside a Not now, then run this again once they signed in.`,
  blocked: (lines: readonly string[]) =>
    ["Not ready to share. Nothing was kept or sent.", ...lines.map((line) => `- ${line}`)].join(
      "\n",
    ),
  kept: (ask: string, agreement: boolean) =>
    `Kept for the captain's click; nothing has left this computer. Emit your card with one action whose effect is {"kind":"request_write","ask":"${ask}"} and no label, beside your own Not now. The app draws the account, the repository, the listing and every file under your words${agreement ? ", and asks for the contributor agreement with one tick" : ""}, so repeat none of it.`,
  none: "This task has no share, and no --id was given.",
  unsent: "Waiting for the captain's click on your card. Nothing has been sent.",
  running: "The app is publishing it now.",
  stopped: (why: string) =>
    `It stopped partway after the captain's click: ${why} Run ${SHARE_COMMAND} finish; it makes nothing twice and needs no new click.`,
  notSent: (why: string) => `Not published: ${why} Draft it again and show its new card to go on.`,
  noPull: "GitHub shows no pull request for this listing.",
  listed: "It is live: anyone can add it from the app.",
  takenBack: "It is taken back: nobody can add it from the app any more.",
  waiting: "The registry has not answered yet. Check again later.",
  closed: "The pull request was closed without being listed.",
  nothingToFinish: "This task has no share that stopped partway.",
};

const invalid = (text: string): ShareAnswer => ({ text, refused: "invalid" });
const refuse = (text: string): ShareAnswer => ({ text, refused: "refused" });

/** Every file the card draws as a picture gets the app's own copy of it now. */
function withPictures(share: ShareAskFacts, keep: (file: string) => string | undefined) {
  if (!share.files) return share;
  const files = share.files.map((file) => {
    if (!/\.(?:png|jpe?g|webp)$/i.test(file.path)) return file;
    const picture = keep(join(share.dir, "files", share.listing.id, file.path));
    if (!picture) throw new Error(`${file.path} could not be read as a picture.`);
    return { ...file, picture };
  });
  return { ...share, files };
}

/** `capture_panel`'s made-up side for one task (docs/listing-share.md, "A panel's pictures"). */
export function taskPanelPreview(host: ShareHost, taskId: string) {
  const { drawPreview } = host;
  if (!drawPreview) return undefined;
  return (input: { folder: string; samples: string }, signal?: AbortSignal) =>
    savePanelPreviews(
      input,
      {
        draw: drawPreview,
        held: async () => host.held(),
        login: host.login,
        live: async () => (await host.items()).map(({ folder }) => folder),
        scratch: join(host.root(taskId), `preview-${randomUUID()}`),
      },
      signal,
    );
}

export function taskShare(host: ShareHost, taskId: string): TaskShare {
  const root = () => host.root(taskId);

  const keep = (drafted: Awaited<ReturnType<typeof draftShare>>): ShareAnswer => {
    if ("refusals" in drafted) return refuse(SAY.blocked(refusalLines(drafted.refusals)));
    const share = withPictures(drafted.share, (file) => host.keepPicture(taskId, file));
    const ask = host.keep(taskId, share);
    // i18n-exempt: served to the crewmate as the share command's answer
    return {
      data: {
        ask,
        listing: listingFacts(share.listing),
        account: share.login,
        ...(share.repository
          ? {
              repository: `${share.login}/${share.repository.name}`,
              repositoryIs: share.repository.creates ? "made by the click" : "already there",
            }
          : {}),
        ...(share.files
          ? {
              files: share.files.map((file) => ({
                path: file.path,
                bytes: file.bytes,
                change: file.change,
              })),
            }
          : {}),
        ...(share.removed ? { removed: share.removed } : {}),
        ...(share.meantPublic ? { meantPublic: share.meantPublic } : {}),
        note: SAY.kept(ask, share.agreement !== undefined),
      },
    };
  };

  const pullFacts = async (github: ShareGitHub, id: string): Promise<ShareAnswer> => {
    const account = await github.account();
    const [pull] = await github.pulls(host.registry, account.login, listingBranch(id));
    if (!pull) return { data: { state: "none", note: SAY.noPull } };
    const said = (await github.comments(host.registry, pull.number)).filter(({ author, body }) =>
      isRegistryComment({ user: author, body }),
    );
    const words = said.at(-1)?.body;
    const back = pull.title === `Take back ${id}`;
    const state = pull.merged ? "listed" : pull.state === "open" ? "waiting" : "closed";
    // i18n-exempt: served to the crewmate as the share command's answer
    return {
      data: {
        state: back && pull.merged ? "taken back" : state,
        pull: pull.number,
        url: pull.url,
        note: pull.merged
          ? back
            ? SAY.takenBack
            : SAY.listed
          : pull.state === "open"
            ? SAY.waiting
            : SAY.closed,
        ...(words
          ? {
              registrySaid: fencedAnswer(words, {
                label: "registry",
                value: randomBytes(FENCE_BYTES).toString("hex"),
                at: host.now(),
              }),
            }
          : {}),
      },
    };
  };

  return {
    items: async () => ({ data: { items: await host.items() } }),

    check: async ({ folder, meantPublic }) => {
      if (!isAbsolute(folder)) return invalid(SAY.folder);
      const dir = join(root(), randomUUID());
      try {
        const name = basename(resolve(folder));
        const files = join(dir, name);
        await copyPlainTree(resolve(folder), files);
        const verdict = await checkShare({ folder: files }, files, {
          builtinRunbooksDir: host.builtinRunbooksDir,
          held: host.held,
          login: host.login(),
          meantPublic,
          words: name,
        });
        if (!verdict.pass) return refuse(SAY.blocked(refusalLines(verdict.refusals)));
        const { kind, id, version } = verdict;
        return {
          data: {
            ready: true,
            kind,
            id,
            version,
            files: verdict.files.map(({ path, bytes }) => ({ path, bytes: bytes.length })),
          },
        };
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },

    draft: async (input) => {
      if (!isAbsolute(input.folder)) return invalid(SAY.folder);
      const github = host.github();
      if (!github) return refuse(SAY.signIn);
      return keep(await draftLinked(root(), taskId, input, { ...host, github }));
    },

    withdraw: async ({ id }) => {
      const github = host.github();
      if (!github) return refuse(SAY.signIn);
      return keep(await draftWithdrawal(root(), id, { ...host, github }));
    },

    status: async ({ id }) => {
      const held = host.shareOf(taskId);
      const share = held?.ask.share;
      if (held && share && (id === undefined || id === share.listing.id)) {
        const { ask, running, stopped } = held;
        if (running) return { data: { state: "publishing", note: SAY.running } };
        if (stopped) {
          // i18n-exempt: served to the crewmate as the share command's answer
          const why = ask.outcome?.kind === "unknown" ? ask.outcome.why : "the app was closed.";
          return { data: { state: "stopped", note: SAY.stopped(why) } };
        }
        // i18n-exempt: served to the crewmate as the share command's answer
        if (ask.sentAt === undefined) return { data: { state: "not sent", note: SAY.unsent } };
        if (ask.outcome?.kind === "refused")
          // i18n-exempt: served to the crewmate as the share command's answer
          return { data: { state: "not sent", note: SAY.notSent(ask.outcome.why) } };
      }
      const about = id ?? share?.listing.id;
      if (!about) return invalid(SAY.none);
      const github = host.github();
      if (!github) return refuse(SAY.signIn);
      return pullFacts(github, about);
    },

    finish: async () => {
      const sent = await host.finish(taskId);
      if (!sent) return refuse(SAY.nothingToFinish);
      const { outcome } = sent;
      if (outcome.kind === "unknown") return refuse(SAY.stopped(outcome.why));
      if (outcome.kind === "refused") return refuse(SAY.notSent(outcome.why));
      return { data: { published: true, ...(sent.answer ? { answer: sent.answer } : {}) } };
    },
  };
}

/**
 * A draft of an item that may already have a shared copy: it goes to that
 * copy's listing and no second one, holds back what the captain kept to
 * themself, and carries how their own files stood, which the click saves.
 */
async function draftLinked(
  root: string,
  taskId: string,
  input: DraftInput,
  host: Omit<ShareHost, "github"> & DraftHost,
): Promise<Drafted> {
  const { copies, github, registry } = host;
  const draft = await itemIn(resolve(input.folder));
  const from = await copies?.drafting(taskId, draft, input.item);
  if (input.item !== undefined && !from)
    // i18n-exempt: served to the crewmate as the share command's refusal
    return refusedDraft(`The captain has no ${draft.kind} "${input.item}" of their own.`);
  const linked = from && copies?.linkedShare(from.item);
  if (from && linked && linked.listing !== draft.id) {
    const listed = (await host.listed?.())?.some((one) => one.id === linked.listing);
    // A first share the registry turned down holds no name, so the item may take another.
    const branch = listingBranch(linked.listing);
    const waits = async () =>
      (await github.pulls(registry, (await github.account()).login, branch)).some(
        (pull) => pull.merged || pull.state === "open",
      );
    if (listed || (await waits()))
      // i18n-exempt: served to the crewmate as the share command's refusal
      return refusedDraft(
        `The captain's ${from.item.kind} "${from.item.id}" is already shared as "${linked.listing}", from ${linked.repository}, and one item never gets a second listing.`,
        `Give your copy the id "${linked.listing}" (${from.item.kind === "panel" ? "its folder's name" : "the id in its runbook.json"}) and draft again.`,
      );
  }
  const drafted = await draftShare(root, input, host);
  if ("refusals" in drafted || !from) return drafted;
  const { share } = drafted;
  const { repository, listing } = share;
  const files = join(share.dir, "files", listing.id);
  const inShared = async (path: string) =>
    repository?.parent
      ? textAt(
          join(share.dir, `${repository.name}.git`),
          repository.parent,
          listing.folder ? `${listing.folder}/${path}` : path,
        )
      : undefined;
  const found = await keptInDraft(from.place, linked?.kept ?? [], files, inShared);
  const named = ({ change }: HeldChange) => input.sharesKept?.includes(keptId(change)) ?? false;
  const held = found.filter((one) => !named(one));
  // Only what this draft holds goes out, so a change named and left out of it stays kept.
  const sharesKept = found.filter(named).map(({ change }) => keptId(change));
  if (held.length > 0) {
    await rm(share.dir, { recursive: true, force: true });
    return {
      refusals: held.map(({ change, files }) => ({
        // i18n-exempt: served to the crewmate as the share command's refusal
        why: `The captain keeps this change to themself, and the draft holds it: ${keptWords(change)}`,
        // i18n-exempt: served to the crewmate as the share command's refusal
        fix: `Take these lines out of your copy: ${files.map(heldLines).join("; ")}. A line your copy needs for something else passes once it is written another way. Only when the captain says in their own words that this change may go out, draft with --share-kept ${keptId(change)}.`,
      })),
    };
  }
  return {
    share: {
      ...share,
      own: { item: from.item, state: from.state },
      ...(sharesKept.length > 0 ? { sharesKept } : {}),
    },
  };
}

const refusedDraft = (why: string, fix?: string): Drafted => ({
  refusals: [{ why, ...(fix ? { fix } : {}) }],
});

/** A kept change as a crewmate reads it: what it did, where the record says, and its files. */
export function keptWords({ changes, files }: KeptChange): string {
  const words = changes.map((change) => change.words).join(" ");
  // i18n-exempt: served to the crewmate, never shown to a person
  return `${words || "no description was kept."} (${files.join(", ")})`;
}

function listingFacts(listing: DraftListing) {
  const { id, kind, name, description, license } = listing;
  return { id, kind, name, description, license, version: shareVersion(listing) };
}
