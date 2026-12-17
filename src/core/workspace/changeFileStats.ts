import { type ChangeFileStat, changeFileStatSchema } from "@shared/changeFileStat";
import { changeReadingBase } from "./changeReading";
import { git } from "./git";

/** Both reads name immutable commits. Never request a patch or interpret git's quoted path display. */
export async function changeFileStats(
  repo: string,
  destination: string | undefined,
  head: string,
  batchBases?: readonly string[],
): Promise<ChangeFileStat[]> {
  // Only recorded batch boundaries may exclude unmerged work; an ordinary task parent may itself be part of what merges.
  const base = await changeReadingBase(repo, head, { defaultBranch: destination, batchBases });
  const args = [
    "-z",
    "--no-renames",
    "--ignore-submodules=none",
    "--no-ext-diff",
    "--no-textconv",
    base,
    head,
    "--",
  ];
  const [names, counts] = await Promise.all(
    ["--name-status", "--numstat"].map((flag) =>
      git(repo, ["diff", flag, ...args], { trim: false }),
    ),
  );
  const field = (value: string) => {
    if (!value) return [];
    if (!value.endsWith("\0")) throw new Error("Truncated changed-file reading");
    return value.slice(0, -1).split("\0");
  };
  const status = field(names ?? "");
  const rows = field(counts ?? "");
  if (status.length !== 2 * rows.length) throw new Error("Incomplete changed-file reading");
  return rows.map((row, index) => {
    const match = /^(\d+|-)\t(\d+|-)\t([\s\S]+)$/.exec(row);
    if (!match || match[3] !== status[2 * index + 1])
      throw new Error("Mismatched changed-file reading");
    return changeFileStatSchema.parse({
      path: match[3],
      status: status[2 * index],
      added: match[1] === "-" ? null : Number(match[1]),
      deleted: match[2] === "-" ? null : Number(match[2]),
    });
  });
}
