The look may carry `crewLabels`, what each crewmate's label in the crew animation shows: `model`, `key`, `short` or `off`; without it the look's `showCrewModelNames` says whether model names show.
Views without this change are not sent the field.
A panel's `settings.current` read and change may name `crew-labels`, whose value is `{ label }`; a home without the change refuses the name, so the panel reads `crew-model-names` instead.
