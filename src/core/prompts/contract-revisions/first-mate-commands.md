# The first mate's tools become commands

The captain approved the plan that asked whether the first mate's tools should follow the crew's into commands: yes, once commands had passed for crewmates.
Every typed tool's description and schema rode each of the first mate's requests, most of what a first message cost.

What the first mate is now told, while its runtime's switch is on (alpha builds; release builds are unchanged):

- It holds `app_command`, which runs the app's own commands and no other program, and `read_more`.
- The prompt lists each tool once: its name, which a saved direction or an older message may use, the command that runs it, and the tool's own description, whole.
- It reads a verb's whole help before that verb's first call in a conversation, and again after a summary. The help is the tool's own description and parameters, with each tool they name written as its command and a rule they keep on another tool's field written out.
- Every sentence that named a tool names its command: the prompt, the tools' own words, wakes, context and refusals.

No rule is dropped or moved: each stays in the core, its tool's description or field, or the refusal that states it.
A first mate on commands reads a tool's description in the prompt's list, where one on typed tools reads it too, and each field's rule in the verb's help.
The words the switch adds say only how a command is run: through `app_command`, with `--input` for a next call given as a tool and its args, the help read before a verb's first call, and `;` between calls that need nothing from each other's answers.
One sentence is worded for commands alone, at the end of the close command's description: "While a task's note is still on the captain's screen, leave the task open."
A first mate on commands reads that command's help at the moment it would close, and without the sentence closes a finished answer's task with its note still up; one on typed tools, served the same wake, leaves it open.
A whole call given with `--input` names each field by its name or as its flag spells it, and a key that is no field of the verb refuses the call, so no field is dropped unsaid.
With the switch off, every served sentence, tool and schema is unchanged.

Homes: how a command is called is the command tool's description and the prompt's list; everything else keeps its home.
The fixed context does not grow with the switch off and falls by more than half with it on.
