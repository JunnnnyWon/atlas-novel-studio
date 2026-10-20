import { describe, expect, it } from "vitest";

describe("citation labels for 물어보기", () => {
  it("names the serial summary and rejects raw ids", async () => {
    const { formatSourceCitation, isReadableCitationRef } = await import("./citation");
    expect(formatSourceCitation({ label: "장편 요약", start: 465, end: 515, sourceText: "x" })).toBe("회차 요약");
    expect(isReadableCitationRef("2화 · 3번째 문단")).toBe(true);
    expect(isReadableCitationRef("SRC1·55-77·418a")).toBe(false);
    expect(isReadableCitationRef("canon·character")).toBe(false);
  });
});
