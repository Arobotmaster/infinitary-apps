# A Windows PC's work keeps its own copy

A Windows PC that runs work and lists this change keeps a copy of Infinitary of its own for its work, apart from the app installed there, and takes the update orders the way a Mac that keeps its own copy does.
It takes the download order (`fm:firstmate:update-download`) with the home's version's published Windows zip (`Infinitary-<version>-windows-x64.zip`) and its SHA-256, and keeps it only when its bytes match.
It takes the update order (`fm:firstmate:update`) too, and asks `FETCH_APP_PATH` for `{ system: "windows", chip: "x64" }`, which a home on this change answers with that zip, relayed from the release as `application/zip`.
It unpacks each version into a new folder of its own and registers its work's Task Scheduler entry anew to start it, on trial: a copy that does not reach the home in time goes back to the one before, and its next hello says `failedUpdate`.
A home on this change sends such a PC the download order first, as it does a Mac that keeps its own copy, and refuses the update before its work is saved when its version published no Windows zip or the release cannot be reached.
A PC that does not list this change is never sent either order, and its home's Devices row says to install the newer Infinitary on that PC, as before.
