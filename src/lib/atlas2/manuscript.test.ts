import { describe, expect, it } from "vitest";
import { appendManuscriptRevision, splitChapterAt, splitChapterAtMany, updateChapter } from "./manuscript";
import { normalizeProject } from "./store";
import type { ManuscriptChapter, Project } from "./types";

function makeProject(chapters: ManuscriptChapter[] = []): Project {
  const now = Date.now();
  return {
    id: "project-test",
    title: "테스트 작품",
    topic: "테스트",
    genre: "장르 미분류",
    logline: "",
    premise: "",
    toneTags: [],
    characters: [],
    episodeSeeds: [],
    sources: [],
    candidates: [],
    reviews: [],
    answers: [],
    creationMode: "manuscript",
    manuscripts: chapters,
    manuscriptRevisions: [],
    createdAt: now,
    updatedAt: now,
    genesisProvider: "local",
    genesisFallback: true,
  };
}

function chapter(id: string, order = 0): ManuscriptChapter {
  return {
    id,
    title: `${order + 1}화`,
    order,
    content: "처음 저장한 원고입니다.",
    version: 1,
    createdAt: 1,
    updatedAt: 1,
  };
}

describe("Atlas2 manuscript state", () => {
  it("normalizes projects saved before manuscript support", () => {
    const old = makeProject() as Project & { manuscripts?: ManuscriptChapter[] };
    delete old.manuscripts;
    delete (old as Partial<Project>).creationMode;
    delete (old as Partial<Project>).manuscriptRevisions;

    const normalized = normalizeProject(old as Project);

    expect(normalized.creationMode).toBe("idea");
    expect(normalized.manuscripts).toEqual([]);
    expect(normalized.manuscriptRevisions).toEqual([]);
  });

  it("rejects stale updates without changing the chapter", () => {
    const project = makeProject([chapter("chapter-a")]);

    const result = updateChapter({ project, chapterId: "chapter-a", baseVersion: 0, content: "덮어쓰기" });

    expect(result).toEqual({ ok: false, reason: "version-conflict" });
    expect(project.manuscripts[0].content).toBe("처음 저장한 원고입니다.");
    expect(project.manuscripts[0].version).toBe(1);
  });

  it("keeps before and after restore points when applying an AI suggestion", () => {
    const project = makeProject([chapter("chapter-a")]);

    const result = updateChapter({
      project,
      chapterId: "chapter-a",
      baseVersion: 1,
      content: "작가가 선택한 수정문입니다.",
      checkpoint: "ai-apply",
    });

    expect(result.ok).toBe(true);
    expect(project.manuscriptRevisions.map((item) => item.reason)).toEqual(["before-ai-apply", "after-ai-apply"]);
    expect(project.manuscriptRevisions[0].content).toBe("처음 저장한 원고입니다.");
    expect(project.manuscriptRevisions[1].content).toBe("작가가 선택한 수정문입니다.");
  });

  it("reorders chapters and keeps at most twenty revisions per chapter", () => {
    const first = chapter("chapter-a", 0);
    const second = chapter("chapter-b", 1);
    const project = makeProject([first, second]);
    for (let index = 0; index < 24; index += 1) {
      first.version = index + 1;
      appendManuscriptRevision(project, first, "manual");
    }

    const result = updateChapter({ project, chapterId: "chapter-b", baseVersion: 1, order: 0 });

    expect(result.ok).toBe(true);
    expect(project.manuscripts.map((item) => item.id)).toEqual(["chapter-b", "chapter-a"]);
    expect(project.manuscriptRevisions.filter((item) => item.chapterId === "chapter-a")).toHaveLength(20);
  });

  it("patches workflow metadata without bumping the manuscript version", () => {
    const project = makeProject([chapter("chapter-a", 0)]);
    const result = updateChapter({
      project,
      chapterId: "chapter-a",
      baseVersion: 1,
      workflowStatus: "revision",
      targetCharacters: 3500,
      chapterGoal: "결말 훅을 남긴다",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.chapter.version).toBe(1);
    expect(result.chapter.workflowStatus).toBe("revision");
    expect(result.chapter.targetCharacters).toBe(3500);
    expect(result.chapter.order).toBe(0);
  });
});

describe("splitChapterAt", () => {
  function doc(lines: string[]) {
    return { type: "doc", content: lines.map((line) => ({ type: "paragraph", content: line ? [{ type: "text", text: line }] : [] })) };
  }

  it("moves the blocks from the cursor onward into a new chapter right after the original", () => {
    const lines = ["1화", "도현이 검을 들었다.", "제2화 만남", "유진이 불렀다."];
    const first = { ...chapter("chapter-a", 0), content: lines.join("\n"), contentRich: doc(lines) };
    const later = { ...chapter("chapter-b", 1), title: "다음 회차" };
    const project = makeProject([first, later]);

    const result = splitChapterAt(project, { chapterId: "chapter-a", baseVersion: 1, blockIndex: 2 });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.chapter.content).toBe("1화\n도현이 검을 들었다.");
    expect(result.chapter.version).toBe(2);
    // The heading line becomes the title and is not duplicated in the body.
    expect(result.created).toMatchObject({ title: "2화 만남", order: 1, content: "유진이 불렀다.", version: 1 });
    expect(project.manuscripts.map((item) => [item.id, item.order])).toEqual([
      ["chapter-a", 0], [result.created.id, 1], ["chapter-b", 2],
    ]);
    // The pre-split text is kept in version history.
    expect(project.manuscriptRevisions.at(-1)).toMatchObject({ chapterId: "chapter-a", reason: "manual" });
    expect(project.manuscriptRevisions.at(-1)?.content).toContain("유진이 불렀다.");
  });

  it("splits plain-text chapters and numbers a non-heading split by position", () => {
    const project = makeProject([{ ...chapter("chapter-a", 0), content: "첫 문단.\n둘째 문단.\n셋째 문단." }]);
    const result = splitChapterAt(project, { chapterId: "chapter-a", baseVersion: 1, blockIndex: 1 });
    expect(result.ok && result.created).toMatchObject({ title: "2화", content: "둘째 문단.\n셋째 문단." });
  });

  it("rejects stale versions, edge positions and empty halves without touching the chapter", () => {
    const project = makeProject([{ ...chapter("chapter-a", 0), content: "본문.\n\n2화" }]);
    expect(splitChapterAt(project, { chapterId: "chapter-a", baseVersion: 9, blockIndex: 1 })).toEqual({ ok: false, reason: "version-conflict" });
    expect(splitChapterAt(project, { chapterId: "chapter-a", baseVersion: 1, blockIndex: 0 })).toEqual({ ok: false, reason: "invalid-position" });
    expect(splitChapterAt(project, { chapterId: "chapter-a", baseVersion: 1, blockIndex: 3 })).toEqual({ ok: false, reason: "invalid-position" });
    expect(splitChapterAt(project, { chapterId: "chapter-a", baseVersion: 1, blockIndex: 2 })).toEqual({ ok: false, reason: "empty-part" });
    expect(splitChapterAt(project, { chapterId: "missing", baseVersion: 1, blockIndex: 1 })).toEqual({ ok: false, reason: "not-found" });
    expect(project.manuscripts).toHaveLength(1);
    expect(project.manuscripts[0]).toMatchObject({ content: "본문.\n\n2화", version: 1 });
    expect(project.manuscriptRevisions).toEqual([]);
  });
});

describe("updateChapter reorder", () => {
  it("returns the chapter with its new order", () => {
    const project = makeProject([chapter("a", 0), chapter("b", 1), chapter("c", 2)]);
    const result = updateChapter({ project, chapterId: "c", baseVersion: 1, order: 0 });
    expect(result.ok && result.chapter.order).toBe(0);
    expect(project.manuscripts.map((item) => [item.id, item.order])).toEqual([["c", 0], ["a", 1], ["b", 2]]);
  });
});

describe("splitChapterAtMany", () => {
  it("splits at every heading in one save and keeps one revision", () => {
    const lines = ["1화", "첫 회차 본문.", "제 2 화", "둘째 본문.", "[3화] 귀환", "셋째 본문.", "4화", "넷째 본문."];
    const first = { ...chapter("chapter-a", 0), content: lines.join("\n") };
    const project = makeProject([first, { ...chapter("chapter-z", 1), title: "다음" }]);
    const result = splitChapterAtMany(project, { chapterId: "chapter-a", baseVersion: 1, blockIndexes: [6, 2, 4] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.chapter.content).toBe("1화\n첫 회차 본문.");
    expect(result.created.map((item) => [item.title, item.content, item.order])).toEqual([
      ["2화", "둘째 본문.", 1], ["3화 귀환", "셋째 본문.", 2], ["4화", "넷째 본문.", 3],
    ]);
    expect(project.manuscripts.find((item) => item.id === "chapter-z")?.order).toBe(4);
    expect(project.manuscriptRevisions.filter((item) => item.chapterId === "chapter-a")).toHaveLength(1);
  });

  it("refuses when any part would be empty and changes nothing", () => {
    const project = makeProject([{ ...chapter("chapter-a", 0), content: "본문\n2화\n3화\n셋째" }]);
    expect(splitChapterAtMany(project, { chapterId: "chapter-a", baseVersion: 1, blockIndexes: [1, 2] })).toEqual({ ok: false, reason: "empty-part" });
    expect(project.manuscripts).toHaveLength(1);
    expect(project.manuscriptRevisions).toEqual([]);
  });
});
