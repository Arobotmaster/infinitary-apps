import {
  type AppToolCommandDef,
  appCommandForTool,
  appToolTable,
  CARD_AXI_COMMAND,
  KNOWLEDGE_AXI_COMMAND,
  TASK_AXI_COMMAND,
} from "./appToolRegistry";

/**
 * The first mate's commands (docs/axi-commands.md, "The first mate's
 * commands"): its typed tools as verbs of five commands, which its one
 * command tool runs (`seatCommands.ts`). A tool a crewmate holds too keeps
 * the crew's command and verb, so one name means one thing in both seats;
 * the rest join the command whose noun they act on. `read_more` stays a
 * tool: it reads on in the command tool's own answer.
 */

export const CREW_AXI_COMMAND = "infinitary-crew-axi";
export const APP_AXI_COMMAND = "infinitary-app-axi";

/**
 * A command and the tool each of its verbs runs. A verb has no words of its
 * own: what a tool is for, and when and how to call it, is said once, in the
 * tool's own description and fields, which the typed tool, the prompt's list
 * and the command's help all serve (`seatCommands.ts`). A second wording here
 * would be heard only by a first mate on commands.
 */
function seatCommand<const V extends Readonly<Record<string, string>>>(command: string, verbs: V) {
  const names = Object.keys(verbs);
  return {
    command,
    // i18n-exempt: served to the first mate in English
    description: `Verbs: ${names.join(", ")}.`,
    verbs: names.map((verb) => ({ verb, tool: verbs[verb] as V[keyof V], does: verb })),
  } as const satisfies AppToolCommandDef;
}

export const SEAT_COMMANDS = [
  seatCommand(CARD_AXI_COMMAND, {
    emit: "emit_card",
    close: "close_card",
    "flag-duplicate": "flag_duplicate",
  }),
  seatCommand(CREW_AXI_COMMAND, {
    spawn: "spawn_crewmate",
    steer: "steer_crewmate",
    interrupt: "interrupt_crewmate",
    status: "crew_status",
    log: "supervision_log",
    "flag-missed": "flag_missed_escalation",
  }),
  seatCommand(TASK_AXI_COMMAND, {
    tasks: "tasks",
    create: "create_task",
    update: "update_task",
    link: "link_tasks",
    move: "move_task",
    settle: "settle_task",
    "open-work": "open_work",
  }),
  seatCommand(KNOWLEDGE_AXI_COMMAND, {
    search: "knowledge",
    record: "record_knowledge",
  }),
  seatCommand(APP_AXI_COMMAND, {
    state: "app_state",
    change: "app_change",
    personalize: "personalize",
    "install-plugin": "install_plugin",
    locate: "locate_project",
    schedule: "schedule_prompt",
    "cancel-schedule": "cancel_schedule",
    integrations: "integrations",
    "use-integration": "use_integration",
    "ask-secret": "ask_secret",
    correction: "correction_case",
  }),
] as const;

export type SeatToolName = (typeof SEAT_COMMANDS)[number]["verbs"][number]["tool"];

export const SEAT_COMMAND_TABLE = appToolTable(SEAT_COMMANDS, false);

export const SEAT_TOOL_NAMES: readonly SeatToolName[] = SEAT_COMMANDS.flatMap((entry) =>
  entry.verbs.map(({ tool }) => tool),
);

/** A seat tool as its command writes it, or `undefined` for a tool the seat lacks. */
export function seatCommandWords(tool: string): string | undefined {
  const entry = appCommandForTool(tool, SEAT_COMMAND_TABLE);
  return entry && `${entry.command} ${entry.verb}`;
}
