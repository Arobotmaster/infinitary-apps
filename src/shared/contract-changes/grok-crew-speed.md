# Crew speed for Grok models

A computer that runs work and lists this change applies the home's crew speed to Grok models as it does to Codex models: Fast sends `service_tier` "priority" on the same model and account, and Standard sends "default".
Its sign-in model rows may name `servedSpeed` and `servedSpeedAt`, the speed a reply to a faster crew request last served on that account and model, and when, sent only within 24 hours of it.
The home's Models board rows (`inf:models:slots`) may name `servedSpeed` the same way.
A computer that does not list this change sends Grok crew requests at Standard as before, and its home records in the task's Activity that the computer must be updated before it can use that speed for Grok.
An older home ignores the two row fields.
