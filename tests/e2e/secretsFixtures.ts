import { realpathSync } from "node:fs";
import { userInfo } from "node:os";
import { basename } from "node:path";
import { newReference } from "../../src/core/secrets/settings";
import { secretName } from "../../src/shared/secretNames";
import { SECRET_APPROVAL_CARD_WORDS, secretsNamed } from "../../src/shared/secrets";

/**
 * A link for a Mac used from this Mac itself, as the stand-in phone pairs: it
 * joins as a view that only controls, and says it is a phone when it connects.
 */
export const PAIRED_FROM_HERE = {
  kind: "mac",
  window: true,
  user: { name: userInfo().username, uid: process.getuid?.() ?? userInfo().uid },
} as const;
export const LABEL = "Staging deployment";
export const REFERENCE = "staging-deploy";
/** The reference the controller makes from LABEL when Settings adds it; the page asks for none. */
export const ENTERED = newReference(LABEL, []);
export const TOKEN = "invented-staging-proof-token";
export const REASON = "Check the staging deployment";
export type SavedForTitle = readonly { ref: string; label: string; environment?: string }[];
/** The requested secrets named among every saved one, as Settings names them. */
export const titleNames = (saved: SavedForTitle) =>
  saved.map((one) =>
    secretName(
      saved.map((entry) => ({ ...entry, environment: entry.environment ?? "" })),
      one.ref,
    ),
  );
/** A service use's approval card title: the named secrets and the task that asked. */
export const approvalTitle = (saved: SavedForTitle, task: string | null = null) =>
  SECRET_APPROVAL_CARD_WORDS.title(secretsNamed(titleNames(saved)), task);
/** A program run's approval card title: the named secrets and the program that receives them. */
export const programTitle = (saved: SavedForTitle, program: string) =>
  SECRET_APPROVAL_CARD_WORDS.titleProgram(titleNames(saved), program);
// A run names the real file behind its program: on Debian and Ubuntu /bin/sh is dash.
export const SH = basename(realpathSync("/bin/sh"));
export const TRUE = basename(realpathSync("/usr/bin/true"));
