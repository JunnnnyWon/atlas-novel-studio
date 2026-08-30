import { describe, expect, it } from "vitest";
import { formatAskAnswer, loosenAskAnswer, parseAskSpans } from "./ask-answer-format";

describe("ask answer format", () => {
  it("splits a dense Korean blob into paragraphs", () => {
    const text = loosenAskAnswer("세린은 아직 모릅니다. 기록실만 알고 있습니다. 관계는 변하지 않았습니다.");
    expect(text.split("\n\n").length).toBeGreaterThan(1);
    const blocks = formatAskAnswer(text);
    expect(blocks.every((block) => block.type === "paragraph")).toBe(true);
    expect(blocks.length).toBeGreaterThan(1);
  });

  it("keeps headings, lists, and emphasis", () => {
    const blocks = formatAskAnswer("## 지식\n\n세린은 **모릅니다**.\n\n- 기록실\n- 황태자");
    expect(blocks[0]).toEqual({ type: "heading", text: "지식" });
    expect(blocks[1]?.type).toBe("paragraph");
    if (blocks[1]?.type !== "paragraph") return;
    expect(blocks[1].spans.some((span) => span.type === "strong" && span.text === "모릅니다")).toBe(true);
    expect(blocks[2]).toMatchObject({ type: "list" });
  });

  it("parses inline markers without leftover asterisks", () => {
    const spans = parseAskSpans("이름은 *세린*이고 단서는 `기록실`입니다.");
    expect(spans).toEqual([
      { type: "text", text: "이름은 " },
      { type: "em", text: "세린" },
      { type: "text", text: "이고 단서는 " },
      { type: "code", text: "기록실" },
      { type: "text", text: "입니다." },
    ]);
  });
});
