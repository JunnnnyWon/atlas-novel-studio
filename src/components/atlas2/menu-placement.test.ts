import { describe, expect, it } from "vitest";
import { choosePopoverPlacement } from "./Menu";

describe("choosePopoverPlacement", () => {
  it("opens upward when a bottom trigger has no room below (Ask answer ⋯ menu)", () => {
    expect(choosePopoverPlacement({ preferred: "bottom", triggerTop: 840, triggerBottom: 872, viewportHeight: 900, popoverHeight: 90 }))
      .toEqual({ placement: "top", maxHeight: 826 });
  });

  it("keeps the preferred side when it fits", () => {
    expect(choosePopoverPlacement({ preferred: "bottom", triggerTop: 100, triggerBottom: 132, viewportHeight: 900, popoverHeight: 300 }))
      .toEqual({ placement: "bottom", maxHeight: 754 });
  });

  it("caps the height so every item is reachable by scrolling", () => {
    const result = choosePopoverPlacement({ preferred: "bottom", triggerTop: 400, triggerBottom: 432, viewportHeight: 800, popoverHeight: 900 });
    expect(result.placement).toBe("top");
    expect(result.maxHeight).toBe(386);
  });
});
