# The links to shared copies

The `shared-copies` migration adds the table `shared_copies`:
one row per listing of the person's,
with the panel or runbook it belongs to and a JSON column `facts` (`src/core/listings/sharedCopyStore.ts`, its only writer; `docs/listing-share.md`, "Linked copies").
Every start fills it from the shares kept on tasks,
so a database from before gets its links with no step by hand.
A row whose facts this build cannot read is left where it is and read as no link.
That start seeks those tasks through the optional `task_permissions_share` index,
installed on opening the current schema without a migration version,
which an older build keeps up to date on its own writes.
The files of each saved state stay in the personal workspace's git,
held by `refs/shared-copies/<tree>`.
An older build reads neither the table nor the refs,
so the saved-data format revision stays.
A share kept on a task may also hold `own` and `sharesKept` (the kept changes it lets out, each by `keptId`),
which an older build ignores.
`own.state` is null for a share made before the workspace's first commit,
and the next read of GitHub saves the person's files then.
