import type { CustomApiAddress } from "@shared/customApi";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { commands, userEvent } from "vitest/browser";
import { CustomApiForm } from "../../src/renderer/src/accounts/CustomApiForm";
import { fakeBridge } from "./bridge";
import { afterNextFrame, shown } from "./devicesTab";

// The bug: the reserved-address journey in tests/e2e/custom-api.spec.ts timed
// out under parallel load waiting for a model line's ID after pressing Add by
// hand. The address's refusal arrived between that press and its release; its
// sentence and the exception under the address pushed Add by hand down, the
// release landed beside it and no line was added. A press held in the form
// keeps that answer back until its release (docs/custom-api.md).

const TYPED = "https://fakeip.example.test/v1";

/** The core's answer for a name a fake-IP proxy app answers, as the journey's DNS gives it. */
const REFUSED: CustomApiAddress = {
  destination: TYPED,
  failure: "destination",
  answers: [
    { address: "198.18.0.42", kind: "reserved" },
    { address: "2606:4700:10::6814:2011", kind: "public" },
  ],
  exceptionOffered: true,
};

test("a press on Add by hand held while a refused address's answer arrives adds a model line", async () => {
  const answers: ((answer: CustomApiAddress) => void)[] = [];
  const bridge = fakeBridge({
    "inf:accounts:custom:profiles": [],
    "inf:accounts:custom:address": () =>
      new Promise<CustomApiAddress>((resolve) => {
        answers.push(resolve);
      }),
  });
  Object.defineProperty(window, "infinitary", { configurable: true, value: bridge.api });
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  try {
    root.render(<CustomApiForm onClose={() => root.render(null)} />);
    const address = await shown("[data-custom-api-form] input[id$='-address']");
    await userEvent.fill(address, TYPED);
    await expect.poll(() => bridge.requests("inf:accounts:custom:address").at(-1)).toEqual([TYPED]);
    await commands.pressMouseOn('[data-custom-api-form] >> role=button[name="+ Add by hand"]');
    answers.at(-1)?.(REFUSED);
    await afterNextFrame();
    await commands.releaseMouse();
    await expect.poll(() => mount.querySelectorAll("[data-custom-model-row]").length).toBe(1);
    await expect
      .poll(() => mount.querySelector("[data-custom-answers]")?.textContent)
      .toContain("198.18.0.42");
  } finally {
    root.unmount();
    mount.remove();
  }
});
