import { describe, expect, it } from "vitest";
import { CHAPTER_ROW_HEIGHT_PX, chapterListWindow, filterChapters, normalizeChapterWorkflow } from "./chapter-workflow";
import type { ManuscriptChapter } from "./types";

function chapter(partial: Partial<ManuscriptChapter> & Pick<ManuscriptChapter, "id" | "title" | "order">): ManuscriptChapter {
  return {
    content: `${partial.title} 본문`,
    version: 1,
    createdAt: 1,
    updatedAt: 1,
    workflowStatus: "draft",
    ...partial,
  };
}

describe("chapter workflow helpers", () => {
  it("defaults missing workflow fields and filters by status", () => {
    expect(normalizeChapterWorkflow({}).workflowStatus).toBe("draft");
    const chapters = [
      chapter({ id: "a", title: "1화", order: 0, workflowStatus: "draft" }),
      chapter({ id: "b", title: "2화", order: 1, workflowStatus: "published" }),
      chapter({ id: "c", title: "휴지통", order: 2, deletedAt: 9 }),
    ];
    expect(filterChapters(chapters, { status: "published" }).map((item) => item.id)).toEqual(["b"]);
    expect(filterChapters(chapters, { query: "1화" }).map((item) => item.id)).toEqual(["a"]);
  });

  it("windows a 100-chapter list without reading bodies", () => {
    const chapters = Array.from({ length: 100 }, (_, order) => chapter({
      id: `ch-${order}`,
      title: `${order + 1}화`,
      order,
    }));
    const window = chapterListWindow(chapters, CHAPTER_ROW_HEIGHT_PX * 40, CHAPTER_ROW_HEIGHT_PX * 10);
    expect(window.height).toBe(100 * CHAPTER_ROW_HEIGHT_PX);
    expect(window.end - window.start).toBeGreaterThan(10);
    expect(window.start).toBeGreaterThan(0);
    expect(chapters).toHaveLength(100);
  });
});
