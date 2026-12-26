# Resource limits on a work computer

The home sends `inf:working-copy:cache-age` to computers that list `workspace-resource-controls`.
It sends the current age when the setting changes, when a work computer comes into reach, and on the periodic cache pass.
The order reaches only the computer's idle pool.
The idle pool receives working copies only after the work is saved, landed or explicitly discarded.
Expiry removes those cached checkouts without touching active task copies or recovery refs.

The home sends an idle detach for Antigravity only when the computer lists both `idle-let-go` and `workspace-resource-controls`.
The work computer keeps its existing checks for an active conversation and its own background work.
Before stopping the Antigravity program, it checks that the program can reopen the conversation and that the ACP process has no live children.
A computer without the new change keeps its existing session and pool rules.
