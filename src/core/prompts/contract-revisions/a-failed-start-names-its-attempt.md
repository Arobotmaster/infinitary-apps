# A failed start's wake names its attempt and says when a retry failed the same way

INF-13480's answer, finding 3, which the captain chose to build: a started task failed, the first mate started it again six seconds later, and that start failed for the same reason.
The inbox dropped the second `queued-start-failed` wake as a repeat of the first, so the first mate never heard of it and the task sat for two hours.

Each `queued-start-failed` wake now carries `attempt`, the start it is about, so a retry's failure is never a repeat of the last one.
The tries the app makes by itself while the task stays in line share one attempt, so they stay one wake as before.
When the start before it failed for the same reason, the wake also carries `again`: "could not start" reads "could not start again, for the same reason as its last failed start", and a task still open for the first mate says to change what stopped it before `update_task start_now` tries it again.
A wake without `again` reads as it did.

Its home: the wake (`StartSettle.failedWake` in `src/core/orchestrator/startSettle.ts`, its words in `startWakes.ts`).
The fixed context does not change.
