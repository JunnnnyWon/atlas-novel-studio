import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { plainTextFromTipTapJson, plainTextToTipTapDoc } from "./manuscript-plain";

const here = dirname(fileURLToPath(import.meta.url));
const analyzeRouteSource = readFileSync(
  join(here, "../../app/api/atlas2/projects/[id]/manuscripts/[chapterId]/analyze/route.ts"),
  "utf8",
);

describe("manuscript plain text derivation", () => {
  it("derives plain text from TipTap JSON without HTML tags", () => {
    const doc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "잿빛 ", marks: [{ type: "bold" }] },
            { type: "text", text: "안개" },
          ],
        },
        { type: "paragraph", content: [{ type: "text", text: "탑을 휘감았다." }] },
      ],
    };
    expect(plainTextFromTipTapJson(doc)).toBe("잿빛 안개\n탑을 휘감았다.");
    expect(plainTextFromTipTapJson(doc)).not.toContain("<");
    expect(plainTextFromTipTapJson(doc)).not.toContain("bold");
  });

  it("opens legacy chapters as plain paragraphs when contentRich is missing", () => {
    expect(plainTextFromTipTapJson(plainTextToTipTapDoc("첫 줄\n둘째 줄"))).toBe("첫 줄\n둘째 줄");
  });

  it("keeps analyze on chapter.content plain text only", () => {
    expect(analyzeRouteSource).toContain("text: chapter.content");
    expect(analyzeRouteSource).not.toContain("contentRich");
    expect(analyzeRouteSource).not.toContain("getHTML");
  });
});
