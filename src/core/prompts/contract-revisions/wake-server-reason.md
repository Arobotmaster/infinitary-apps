# A refused turn's wake quotes the server's reason

Outside issue #1393: a custom connection's server refused every turn after a conversation was shortened, and the first mate heard only a status, never what the server objected to.
The `outage-failed`, `turn-failed` and `provider-stuck` wakes now close the failure's words with the server's own reason when the turn carried one (`turn_failed`'s `serverReason`): `The server's reason: "<reason>".`
The wake is the fact's one home; the fixed context does not grow, since the words are served only with the wake.
