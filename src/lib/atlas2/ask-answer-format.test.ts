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

describe("markdown that used to leak into answers", async () => {
  const { stripInlineMarkdown, parseAskSpans: spans, formatAskAnswer: format } = await import("./ask-answer-format");
  it("renders bold inside the uncertainty note (production sample)", () => {
    const text = "불확실: 제공된 근거만으로는 관계의 **이전 상태**나 **구체적인 변화 양상**을 단정하기 어렵습니다.";
    const parsed = spans(text);
    expect(parsed.filter((span) => span.type === "strong").map((span) => span.text)).toEqual(["이전 상태", "구체적인 변화 양상"]);
    expect(parsed.map((span) => span.text).join("")).not.toContain("*");
  });

  it("removes unclosed or nested markers instead of showing them", () => {
    expect(spans("관계는 **계약 결혼이다").map((span) => span.text).join("")).toBe("관계는 계약 결혼이다");
    expect(spans("***중요***한 점").map((span) => [span.type, span.text])).toEqual([["strong", "중요"], ["text", "한 점"]]);
    expect(spans("__굵게__ 표시").map((span) => span.type)).toEqual(["strong", "text"]);
  });

  it("keeps scene breaks and multiplication-like stars", () => {
    expect(stripInlineMarkdown("* * *")).toBe("* * *");
    expect(stripInlineMarkdown("3 * 4")).toBe("3 * 4");
  });

  it("strips headings, bold, code and stray markers for plain-text surfaces", () => {
    expect(stripInlineMarkdown("#### 정리\n**계약** 결혼은 `비밀`이고 *비공개*다 **")).toBe("정리\n계약 결혼은 비밀이고 비공개다 ");
  });

  it("supports deeper headings, numbered lists and quotes", () => {
    const blocks = format("#### 관계 정리\n\n1. 계약 결혼\n2. **비밀** 의뢰\n\n> 인용된 문장");
    expect(blocks[0]).toEqual({ type: "heading", text: "관계 정리" });
    expect(blocks[1]).toMatchObject({ type: "list", ordered: true });
    expect(blocks[2]).toEqual({ type: "paragraph", spans: [{ type: "text", text: "인용된 문장" }] });
  });
});
