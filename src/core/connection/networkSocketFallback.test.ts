import { expect, it, vi } from "vitest";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";

it("invalidates INA-59 telemetry when work falls back to an older socket", async () => {
  const at = await home({ heartbeatMs: 500 });
  const grant = await at.join("work", "Mini");
  const old = await connectClient(grant, { answer: () => "old" });
  await vi.waitFor(
    () => expect(at.connection.connectionRtt?.(grant.deviceId)?.status).toBe("fresh"),
    { timeout: 3000 },
  );
  let onFallback: ((value: unknown) => void) | undefined;
  const contacts: string[] = [];
  const stopContacts = at.connection.onWorkDevice((contact) => contacts.push(contact.contact));
  const unsubscribe = at.connection.onWorkSelection?.((deviceId) => {
    if (deviceId === grant.deviceId) onFallback?.(at.connection.connectionRtt?.(grant.deviceId));
  });
  const newer = await connectClient(grant, { answer: () => "new" });
  try {
    await vi.waitFor(
      () => expect(at.connection.connectionRtt?.(grant.deviceId)?.status).toBe("fresh"),
      { timeout: 3000 },
    );
    const beforeClose = contacts.length;
    const fallback = new Promise<unknown>((resolve) => {
      onFallback = resolve;
    });
    await newer.close();
    expect(await fallback).toEqual({ status: "unknown", reason: "missing" });
    expect(contacts).toHaveLength(beforeClose);
    expect(await at.connection.ask(grant.deviceId, "inf:session:personal", [])).toBe("old");
  } finally {
    unsubscribe?.();
    stopContacts();
    void old.close();
  }
});
