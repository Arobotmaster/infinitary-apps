The desktop's `inf:retention:resource-controls:get` and `inf:retention:resource-controls:set` read and save the home's Antigravity idle limit and reusable working-copy cache age.
`inf:working-copy:cache-age` applies the home's choice to only the work computer's own reusable cached copies and never touches an active copy.
The home sends the age order and the idle form of `inf:session:detach` for Antigravity only to computers listing this change.
Older homes offer neither setting, and older work computers retain their existing cleanup and session rules.
