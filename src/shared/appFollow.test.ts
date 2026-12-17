import { describe, expect, it } from "vitest";
import { appFollowLine } from "./appFollow";
import * as m from "./i18n/messages.generated";

// The captain's rule: the home updates first on a click, and the other computers then
// catch up. A copy whose package manager offers a newer version than the home's would
// install past the home if updated there, so its row never says to.
describe("the Devices row of an app that waits for the home's update first", () => {
  it("says to update this computer first, not to run the package manager there", () => {
    const line = appFollowLine({ version: "0.8.4", step: "cannot", reason: "home-first" });
    expect(line).toContain("update this computer first");
    expect(line).not.toContain("update it there with that package manager");
  });
});

// The captain's "why would it not go through by itself?": the row says what the app there said
// stopped it, as its card does, not only that it did not update.
describe("the Devices row of an app whose update did not go through", () => {
  it("adds the app's own words after saying it could not update", () => {
    expect(
      appFollowLine({
        version: "0.8.4",
        step: "failed",
        problem: "Infinitary could not reach the download. Check your connection and try again.",
      }),
    ).toBe(
      `${m.devicesAppFailed({ version: "0.8.4" })} ${m.devicesAppCardSaid({
        problem: "Infinitary could not reach the download. Check your connection and try again.",
      })}`,
    );
  });

  it("says only that it could not when the app said nothing more", () => {
    expect(appFollowLine({ version: "0.8.4", step: "failed" })).toBe(
      m.devicesAppFailed({ version: "0.8.4" }),
    );
  });
});
