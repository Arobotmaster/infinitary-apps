# A home takes its own computer's work over at its start

A home started beside its own computer's work service takes that service's work over before its record opens, so that computer is one device (`docs/devices.md`, "Work a move left beside the first mate").
A home with this change no longer sends `DeviceView.homeWork`, which stays in the schema as a retired optional field; a view that still reads it finds it absent and shows every row on the list.
`DeviceView.joinFailed` is true on that work service's row when its work could not join the home and was put back, so it runs as before.
A view that does not list this change is sent the list without `joinFailed`.
