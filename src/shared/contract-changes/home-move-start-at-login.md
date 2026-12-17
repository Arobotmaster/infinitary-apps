The Ready and the arrival of a first mate's move carry whether the first mate starts when its new computer signs in.
A computer that runs work answers `inf:home:ready` with `canStartAtLogin` when it can set that, and `inf:home-move:ready` passes it on, so the window offers the choice.
`inf:home-move:start` accepts an optional fourth argument, the choice, and takes null for its third when no address was given; the move's list of files carries the choice as `startAtLogin`.
The destination sets Start at login there before it starts the first mate, and puts it back if the move is undone.
A destination or a home without the change offers no choice, and a move that carries none leaves Start at login there as it is.
