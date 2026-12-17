import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AssistantMessage, Context, Model } from "@earendil-works/pi-ai";
import { streamSimple as streamResponses } from "@earendil-works/pi-ai/api/openai-responses";
import { XAI_MODELS } from "@earendil-works/pi-ai/providers/xai.models";
import type { CrewSpeed, SpeedSelection } from "@shared/crewSpeed";
import { afterEach, describe, expect, it } from "vitest";
import { responseFrame, sendCustomStream } from "../../../tests/helpers/customApiDialect";
import type { SessionSpec } from "../session/session";
import { speedRuntime } from "./crewSpeed";
import type { ModelRuntime } from "./types";

/**
 * Grok crew speed on Pi's own xAI wire (INF-13274's approved plan, part 2:
 * "support fast mode for grok models from grok subscription"). Each request
 * goes through Pi's real Responses client to a local socket; the answers are
 * the shapes xAI gave a Grok subscription sign-in in INF-13278's live check.
 */

/** xAI's own words for a tier it does not take, HTTP 422 before any output (INF-13278). */
const XAI_TIER_REFUSAL = {
  error:
    "Failed to deserialize the JSON body into the target type: service_tier: unknown variant `ultrafast`, expected one of `auto`, `default`, `flex`, `standard`, `priority`, `fast`",
};
/** xAI's refusal of a parameter the model lacks, at any tier (INF-13278). */
const XAI_REASONING_REFUSAL = {
  code: "invalid-argument",
  error: "Model grok-4.20-0309-reasoning does not support parameter reasoningEffort.",
};

const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

type Answer = (body: Record<string, unknown>, reply: ServerResponse) => void;

/** A local xAI endpoint answering each request in turn; `bodies` keeps what Pi sent. */
async function xai(answers: Answer[]) {
  const bodies: Record<string, unknown>[] = [];
  const server = createServer(async (request: IncomingMessage, reply) => {
    let text = "";
    for await (const chunk of request) text += chunk;
    const body = JSON.parse(text) as Record<string, unknown>;
    bodies.push(body);
    const answer = answers[bodies.length - 1];
    if (!answer) throw new Error(`No answer for request ${bodies.length}`);
    answer(body, reply);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing endpoint address");
  return { baseUrl: `http://127.0.0.1:${address.port}/v1`, bodies };
}

/** A completed reply naming the tier it served, as xAI's stream does from its first event. */
function served(tier: string, usage = { input: 1000, output: 500 }): Answer {
  const item = {
    type: "message",
    id: "msg_1",
    role: "assistant",
    status: "completed",
    content: [{ type: "output_text", text: "one, two, three" }],
  };
  return (_body, reply) =>
    sendCustomStream(
      reply,
      [
        {
          type: "response.created",
          response: { id: "resp_1", status: "in_progress", service_tier: tier },
        },
        {
          type: "response.output_item.added",
          output_index: 0,
          item: { ...item, status: "in_progress" },
        },
        {
          type: "response.output_text.delta",
          output_index: 0,
          item_id: item.id,
          content_index: 0,
          delta: "one, two, three",
        },
        { type: "response.output_item.done", output_index: 0, item },
        {
          type: "response.completed",
          response: {
            id: "resp_1",
            status: "completed",
            service_tier: tier,
            output: [item],
            usage: { input_tokens: usage.input, output_tokens: usage.output },
          },
        },
      ]
        .map(responseFrame)
        .join(""),
    );
}

function refused(status: number, body: object): Answer {
  return (_body, reply) => {
    reply.writeHead(status, { "Content-Type": "application/json" });
    reply.end(JSON.stringify(body));
  };
}

const GROK_ACCOUNT = "acct_grok";

function grok(baseUrl: string): Model<"openai-responses"> {
  const model = XAI_MODELS["grok-4.7"];
  if (!model) throw new Error("Pi's catalog no longer lists grok-4.7");
  return { ...model, baseUrl } as Model<"openai-responses">;
}

/** A crewmate session's spec (`speed` set) or the first mate's and Decisions' (none). */
function session(saved?: CrewSpeed) {
  const recorded: SpeedSelection[] = [];
  const servedSpeeds: [string, string, CrewSpeed][] = [];
  const spec = {
    binding: { backend: "pi", accountId: GROK_ACCOUNT },
    ...(saved
      ? {
          speed: {
            requested: () => saved,
            record: (_model: unknown, s: SpeedSelection) => recorded.push(s),
          },
        }
      : {}),
  } as unknown as SessionSpec;
  const runtime = speedRuntime(
    { streamSimple: streamResponses } as unknown as ModelRuntime,
    spec,
    () => undefined,
    (accountId, modelId, speed) => servedSpeeds.push([accountId, modelId, speed]),
  );
  return { runtime, recorded, servedSpeeds };
}

const context: Context = {
  systemPrompt: "You are a test endpoint.",
  messages: [{ role: "user", content: "Count to three.", timestamp: 0 }],
};

async function ask(
  runtime: ModelRuntime,
  model: Model<"openai-responses">,
): Promise<AssistantMessage> {
  return runtime.streamSimple(model, context, { apiKey: "xai-test", maxRetries: 0 }).result();
}

describe("Grok crew speed on Pi's xAI wire", () => {
  it("sends priority for a crewmate's Fast, keeps the confirmed tier and Pi's 2× estimate", async () => {
    const endpoint = await xai([served("priority"), served("default")]);
    const fast = session("fast");
    const reply = await ask(fast.runtime, grok(endpoint.baseUrl));
    const standard = session("standard");
    const plain = await ask(standard.runtime, grok(endpoint.baseUrl));

    expect(endpoint.bodies.map((body) => body.service_tier)).toEqual(["priority", "default"]);
    expect(fast.recorded.at(-1)).toEqual({
      requested: "fast",
      sent: "fast",
      confirmed: "priority",
    });
    expect(fast.servedSpeeds).toEqual([[GROK_ACCOUNT, "grok-4.7", "fast"]]);
    // A Standard reply says nothing about Fast, so it is not kept as served.
    expect(standard.servedSpeeds).toEqual([]);
    // Pi's listed grok-4.7 price is $2 in and $6 out per million tokens:
    // 1,000 in and 500 out is $0.005 at default, twice that at priority.
    expect(plain.usage.cost.total).toBeCloseTo(0.005, 10);
    expect(reply.usage.cost.total).toBeCloseTo(0.01, 10);
  });

  it("keeps the first mate and Decisions at Standard while Fast is saved for crew work", async () => {
    const endpoint = await xai([served("default")]);
    const seat = session();
    const reply = await ask(seat.runtime, grok(endpoint.baseUrl));
    expect(reply.stopReason).toBe("stop");
    expect(endpoint.bodies.map((body) => body.service_tier)).toEqual(["default"]);
    expect(seat.recorded).toEqual([]);
    expect(seat.servedSpeeds).toEqual([]);
  });

  it("sends Standard with a reason when Ultrafast is asked of Grok, which sells no Ultrafast", async () => {
    const endpoint = await xai([served("default")]);
    const ultra = session("ultrafast");
    await ask(ultra.runtime, grok(endpoint.baseUrl));
    expect(endpoint.bodies.map((body) => body.service_tier)).toEqual(["default"]);
    expect(ultra.recorded[0]).toEqual({
      requested: "ultrafast",
      sent: "standard",
      reason: "this account does not offer that speed for this model",
    });
  });

  it("retries once at Standard when xAI refuses the tier with a 4xx naming service_tier", async () => {
    const endpoint = await xai([refused(422, XAI_TIER_REFUSAL), served("default")]);
    const fast = session("fast");
    const reply = await ask(fast.runtime, grok(endpoint.baseUrl));
    expect(reply.stopReason).toBe("stop");
    expect(endpoint.bodies.map((body) => body.service_tier)).toEqual(["priority", "default"]);
    expect(fast.recorded.at(-1)).toEqual({
      requested: "fast",
      sent: "standard",
      reason: "the provider explicitly refused the faster speed before producing output",
      confirmed: "default",
    });
  });

  it.each([
    ["a 400 that names another parameter", refused(400, XAI_REASONING_REFUSAL)],
    ["a 500", refused(500, { error: "service_tier unavailable: internal error" })],
  ])("never replays work after %s", async (_name, answer) => {
    const endpoint = await xai([answer, served("default")]);
    const fast = session("fast");
    const reply = await ask(fast.runtime, grok(endpoint.baseUrl));
    expect(reply.stopReason).toBe("error");
    expect(endpoint.bodies).toHaveLength(1);
    expect(fast.recorded.every((selection) => selection.reason === undefined)).toBe(true);
  });
});
