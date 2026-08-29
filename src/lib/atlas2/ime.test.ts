import { describe, expect, it } from "vitest";
import { shouldSubmitOnEnter } from "./ime";

describe("IME submit guard", () => {
  it("does not submit while composing Hangul", () => {
    expect(shouldSubmitOnEnter({ key: "Enter", nativeEvent: { isComposing: true } })).toBe(false);
    expect(shouldSubmitOnEnter({ key: "Enter", nativeEvent: { isComposing: false } })).toBe(true);
    expect(shouldSubmitOnEnter({ key: "Enter" })).toBe(true);
    expect(shouldSubmitOnEnter({ key: "a", nativeEvent: { isComposing: false } })).toBe(false);
    expect(shouldSubmitOnEnter({ key: "Enter", keyCode: 229 })).toBe(false);
  });
});
