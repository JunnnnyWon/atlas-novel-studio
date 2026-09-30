import { describe, expect, it } from "vitest";
import { getSchema } from "@tiptap/core";
import { Node as PmNode } from "@tiptap/pm/model";
import { createManuscriptEditorExtensions } from "./manuscript-editor-extensions";
import { plainRangeToDocRange } from "./plain-offset";

const schema = getSchema(createManuscriptEditorExtensions());

function doc(paragraphs: string[]) {
  return PmNode.fromJSON(schema, {
    type: "doc",
    content: paragraphs.map((text) => ({ type: "paragraph", content: text ? [{ type: "text", text }] : [] })),
  });
}

function slice(node: PmNode, range: { from: number; to: number } | null) {
  return range ? node.textBetween(range.from, range.to, "\n") : null;
}

describe("plainRangeToDocRange", () => {
  it("selects exactly the match inside the first paragraph", () => {
    const node = doc(["비가 내리는 항구에서 지도를 폈다.", "지도는 낡았다."]);
    const plain = node.textBetween(0, node.content.size, "\n");
    const index = plain.indexOf("지도");
    expect(slice(node, plainRangeToDocRange(node, index, index + 2))).toBe("지도");
  });

  it("accounts for block separators in later paragraphs", () => {
    const node = doc(["첫 문단", "", "셋째 문단의 지도"]);
    const plain = node.textBetween(0, node.content.size, "\n");
    const index = plain.lastIndexOf("지도");
    expect(slice(node, plainRangeToDocRange(node, index, index + 2))).toBe("지도");
  });

  it("maps a range that spans paragraphs", () => {
    const node = doc(["하나 둘", "셋 넷"]);
    const plain = node.textBetween(0, node.content.size, "\n");
    const start = plain.indexOf("둘");
    const end = plain.indexOf("셋") + 1;
    expect(slice(node, plainRangeToDocRange(node, start, end))).toBe("둘\n셋");
  });

  it("returns null when the offset is out of range", () => {
    const node = doc(["짧다"]);
    expect(plainRangeToDocRange(node, 20, 22)).toBeNull();
  });
});

describe("findPlainMatches", () => {
  it("returns non-overlapping match offsets and honors the cap", async () => {
    const { findPlainMatches } = await import("./manuscript-editor-extensions");
    expect(findPlainMatches("지도 지도지도", "지도")).toEqual([0, 3, 5]);
    expect(findPlainMatches("aaaa", "aa")).toEqual([0, 2]);
    expect(findPlainMatches("abc", "")).toEqual([]);
    expect(findPlainMatches("x".repeat(10), "x", 3)).toHaveLength(3);
  });
});
