import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export type StubCopilot = { server: Server; url: string; seen: string[] };

/**
 * A stand-in for GitHub's `copilot_internal/user`: it answers a paid seat's
 * reading (premium requests metered, chat and completions unlimited, in
 * the endpoint's `quota_snapshots` shape) for the one GitHub sign-in it knows, and
 * GitHub's 401 for any other.
 */
export async function startStubCopilot(accept: string): Promise<StubCopilot> {
  const stub: StubCopilot = { server: createServer(), url: "", seen: [] };
  stub.server.on("request", (request, response) => {
    const bearer = (request.headers.authorization ?? "").replace(/^Bearer /, "");
    stub.seen.push(bearer);
    if (bearer !== accept) {
      response.writeHead(401, { "content-type": "application/json" });
      response.end(JSON.stringify({ message: "Bad credentials" }));
      return;
    }
    const reset = new Date();
    reset.setUTCMonth(reset.getUTCMonth() + 1, 1);
    const unlimited = (quota_id: string) => ({
      entitlement: 0,
      overage_count: 0,
      overage_permitted: false,
      percent_remaining: 100,
      quota_id,
      quota_remaining: 0,
      remaining: 0,
      unlimited: true,
    });
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        access_type_sku: "monthly_subscriber_quota",
        chat_enabled: true,
        copilot_plan: "individual",
        quota_reset_date: reset.toISOString().slice(0, 10),
        quota_snapshots: {
          chat: unlimited("chat"),
          completions: unlimited("completions"),
          premium_interactions: {
            entitlement: 300,
            overage_count: 0,
            overage_permitted: false,
            percent_remaining: 62,
            quota_id: "premium_interactions",
            quota_remaining: 186,
            remaining: 186,
            unlimited: false,
          },
        },
      }),
    );
  });
  await new Promise<void>((resolve) => stub.server.listen(0, "127.0.0.1", resolve));
  const { port } = stub.server.address() as AddressInfo;
  stub.url = `http://127.0.0.1:${port}/copilot_internal/user`;
  return stub;
}
