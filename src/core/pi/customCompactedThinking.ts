import type { Api, Model } from "@earendil-works/pi-ai";
import type { AgentSession } from "@earendil-works/pi-coding-agent";

type Messages = AgentSession["messages"];

/**
 * The context a custom Anthropic Messages connection sends after compaction:
 * the assistant turns Pi kept from before its summary lose their thinking
 * blocks, signed and redacted alike, and keep every other block (outside
 * issue #1393).
 *
 * Claude binds a thinking block's signature to everything before it. Pi's
 * summary replaced that conversation, so the API refuses each kept block as
 * "bound to a different conversation", and every retry sends the same blocks.
 * Pi's own guard, `block_binding: drop_block`, needs an `anthropic-beta`
 * header the connection never forwards. Removing the kept turns' thinking is
 * Anthropic's other remedy when the client writes the summary, and needs no
 * beta. Thinking produced after the summary is bound to the conversation as
 * sent here, so it stays.
 *
 * A kept turn is an assistant message older than the summary: Pi stamps the
 * summary when it compacts, after every turn it keeps. Budget thinking
 * (Pi's `enabled` type, models without adaptive thinking) is left alone: it
 * requires the final assistant turn of a tool loop to start with its
 * thinking, which a compaction in the middle of a run keeps, and those
 * models' blocks carry no such binding.
 */
export function withoutCompactedThinking(
  messages: Messages,
  model: Model<Api> | undefined,
  thinkingLevel: string | undefined,
): Messages {
  if (model?.api !== "anthropic-messages" || budgetThinking(model, thinkingLevel)) return messages;
  const summary = messages.findLast((message) => message.role === "compactionSummary");
  if (!summary) return messages;
  return messages.map((message) =>
    message.role === "assistant" &&
    message.timestamp <= summary.timestamp &&
    message.content.some((block) => block.type === "thinking")
      ? { ...message, content: message.content.filter((block) => block.type !== "thinking") }
      : message,
  );
}

/** Pi's Messages writer sends `thinking: {type: "enabled", budget_tokens}` exactly then. */
function budgetThinking(model: Model<Api>, thinkingLevel: string | undefined): boolean {
  const compat = model.compat as { forceAdaptiveThinking?: boolean } | undefined;
  return (
    model.reasoning === true &&
    thinkingLevel !== undefined &&
    thinkingLevel !== "off" &&
    compat?.forceAdaptiveThinking !== true
  );
}
