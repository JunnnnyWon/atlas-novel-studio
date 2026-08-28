import { describe, expect, it } from "vitest";
import { characterDelta, inlineDiff } from "./inline-diff";

describe("inline diff", () => {
  it("marks only the changed middle of two similar sentences", () => {
    const parts = inlineDiff("그는 문을 열었다.", "그는 문을 닫았다.");
    expect(parts).toEqual([
      { type: "eq", text: "그는 문을 " },
      { type: "del", text: "열었" },
      { type: "ins", text: "닫았" },
      { type: "eq", text: "다." },
    ]);
    expect(characterDelta("abcd", "ab")).toBe(-2);
  });
});
