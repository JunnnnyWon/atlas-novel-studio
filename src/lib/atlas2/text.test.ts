import { describe, expect, it } from "vitest";
import { suggestManuscriptTitles } from "./text";

describe("manuscript title suggestions", () => {
  it("uses Markdown H1 and H2 before filename and body", () => {
    expect(suggestManuscriptTitles("임시_1화_파일명.md", "# 새벽의 기록관\n## 1화 잿빛 지도\n본문", "md"))
      .toMatchObject({
        suggestedProjectTitle: "새벽의 기록관",
        suggestedChapterTitle: "1화 잿빛 지도",
        suggestionSource: "markdown-heading",
      });
  });

  it("splits a Korean filename into project and chapter titles", () => {
    expect(suggestManuscriptTitles("새벽의_기록관_1화_잿빛_지도.docx", "원고 본문", "docx"))
      .toMatchObject({
        suggestedProjectTitle: "새벽의 기록관",
        suggestedChapterTitle: "1화 잿빛 지도",
        suggestionSource: "filename",
      });
  });

  it("uses a short first line for plain text", () => {
    expect(suggestManuscriptTitles("원고.txt", "검은 강의 밤\n두 번째 문장", "txt"))
      .toMatchObject({
        suggestedProjectTitle: "검은 강의 밤",
        suggestedChapterTitle: "1화",
        suggestionSource: "first-line",
      });
  });
});
