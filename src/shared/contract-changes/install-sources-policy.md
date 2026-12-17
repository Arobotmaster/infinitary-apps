Adds the administrator policy key `allowedInstallSources`, a list of folder, git and npm entries an added runbook or panel must come from.
A runbook view may carry `policyBlocked` when the policy no longer allows the place an added runbook came from, and an off panel may carry `blocked` for an added panel kept from serving for the same reason.
Adds the request `inf:settings:runbooks:remove`, which removes an added runbook from Settings.
An older side reads no such key, shows no blocked rows and offers Remove only through the first mate.
