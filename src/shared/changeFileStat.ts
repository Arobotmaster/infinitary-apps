import { z } from "zod";

/** Counts are null for binaries. Renames are reported as deletion and addition so both names reach the question. */
export const changeFileStatSchema = z.object({
  path: z.string().min(1),
  status: z.enum(["A", "D", "M", "T"]),
  added: z.number().int().nonnegative().nullable(),
  deleted: z.number().int().nonnegative().nullable(),
});
export type ChangeFileStat = z.infer<typeof changeFileStatSchema>;
