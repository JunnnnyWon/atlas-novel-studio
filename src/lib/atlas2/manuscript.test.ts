import { describe, expect, it } from "vitest";
import { appendManuscriptRevision, updateChapter } from "./manuscript";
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
