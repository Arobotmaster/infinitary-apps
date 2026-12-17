# A start that ends in a wait names the start it is about

INF-13490 found it while making every failed start reach the first mate, and filed it as INF-14123.
`update_task start_now` answers at once and says the first mate hears an `[fm-op]` if the start waits for something its tile does not name.
That `asked-start-waits` wake named only the task and the wait's words, so a second start that ended in the same wait within five minutes repeated the last wake's facts, and the inbox dropped it.
The first mate then believed the task had started while it sat with nothing running.

Each `asked-start-waits` wake now carries `attempt`, a new one for each start the first mate asks for, so every such start that waits is told.
The wake's words are unchanged.

Its home: the wake (`StartsBehind.startBehind` in `src/core/orchestrator/startsBehind.ts`, its facts in `startWakes.ts`).
The fixed context does not change.
