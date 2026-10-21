import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { chapterStub, mergeLoadedChapter } from "./project-view";
import {
  baselineFromChapter,
  decideChapterSwitch,
  isManuscriptDirty,
  richContentEqual,
} from "./manuscript-switch";
import type { ManuscriptChapter, Project } from "./types";

const here = dirname(fileURLToPath(import.meta.url));
const editorSource = readFileSync(join(here, "../../components/atlas2/ManuscriptEditor.tsx"), "utf8");

function chapter(id: string, content: string, version = 3): ManuscriptChapter {
  return { id, title: `${id}화`, order: Number(id), content, contentRich: null, version, createdAt: 1, updatedAt: 1 };
}

function projectWith(manuscripts: ManuscriptChapter[]): Project {
  return { id: "p1", manuscripts, manuscriptRevisions: [] } as unknown as Project;
}

/**
 * Drives the editor's chapter-switch logic the way ManuscriptEditor does, and
 * records every autosave payload that would be sent to the server.
 */
function simulateEditor(initial: ManuscriptChapter) {
  const state = {
    activeId: initial.id,
    baseline: baselineFromChapter(initial),
    title: initial.title,
    content: initial.content ?? "",
    contentRich: initial.contentRich ?? null,
  };
  const saves: { chapterId: string; content: string }[] = [];
  const dirty = (project: Project) => isManuscriptDirty({
    active: project.manuscripts.find((item) => item.id === state.activeId),
    baseline: state.baseline,
    title: state.title,
    content: state.content,
    contentRich: state.contentRich,
  });
  const autosaveTick = (project: Project) => {
    if (dirty(project)) saves.push({ chapterId: state.activeId, content: state.content });
  };
  const render = (project: Project, requestedId: string) => {
    const next = project.manuscripts.find((item) => item.id === requestedId) || null;
    const decision = decideChapterSwitch({ next, activeId: state.activeId, baseline: state.baseline, conflict: false });
    if (decision === "load" && next) {
      if (dirty(project)) saves.push({ chapterId: state.activeId, content: state.content });
      state.activeId = next.id;
      state.baseline = baselineFromChapter(next);
      state.title = next.title;
      state.content = next.content || "";
      state.contentRich = next.contentRich ?? null;
    }
    autosaveTick(project);
    return decision;
  };
  return { state, saves, render };
}

describe("chapter switch never saves an empty editor over a manuscript", () => {
  it("reproduces the incident: list stub first, body later", () => {
    // Studio loads chapter 1 with its body; chapter 2 is a list stub (no content).
    let project = projectWith([chapter("1", "1화 원고 본문"), chapterStub(chapter("2", "2화 원고 6216자"))]);
    const editor = simulateEditor(project.manuscripts[0]);

    // User clicks chapter 2 before its body arrives.
    expect(editor.render(project, "2")).toBe("wait");
    expect(editor.state.activeId).toBe("1");

    // Body arrives; Studio merges it and unloads chapter 1 back to a stub.
    project = mergeLoadedChapter(project, chapter("2", "2화 원고 6216자"), true);
    expect(editor.render(project, "2")).toBe("load");
    expect(editor.state.content).toBe("2화 원고 6216자");

    // Nothing was edited, so nothing may be saved — least of all an empty body.
    editor.render(project, "2");
    expect(editor.saves).toEqual([]);
  });

  it("the old rule marked a stub-loaded empty editor as changed", () => {
    // The pre-fix rule: dirty = content !== active.content, with the stub loaded at once.
    const stub = chapterStub(chapter("2", "real text"));
    const legacyDirty = (content: string, active: ManuscriptChapter) => content !== active.content;
    expect(legacyDirty(stub.content || "", stub)).toBe(true); // -> autosave would send ""
    expect(isManuscriptDirty({ active: stub, baseline: null, title: stub.title, content: "", contentRich: null })).toBe(false);
  });

  it("never treats an editor with no loaded body as dirty", () => {
    const stub = chapterStub(chapter("2", "real text"));
    expect(isManuscriptDirty({
      active: stub,
      baseline: baselineFromChapter(stub),
      title: stub.title,
      content: "",
      contentRich: null,
    })).toBe(false);
    expect(baselineFromChapter(stub)).toBeNull();
  });

  it("still saves real edits made to the previous chapter while waiting", () => {
    let project = projectWith([chapter("1", "원래"), chapterStub(chapter("2", "2화"))]);
    const editor = simulateEditor(project.manuscripts[0]);
    editor.state.content = "원래 + 새로 쓴 문장";

    expect(editor.render(project, "2")).toBe("wait");
    // While waiting, autosave keeps targeting chapter 1 with the typed text.
    expect(editor.saves.at(-1)).toEqual({ chapterId: "1", content: "원래 + 새로 쓴 문장" });

    // Body arrives and chapter 1 is unloaded to a stub; its edits are flushed before switching.
    editor.saves.length = 0;
    project = mergeLoadedChapter(project, chapter("2", "2화"), true);
    expect(editor.render(project, "2")).toBe("load");
    expect(editor.saves).toEqual([{ chapterId: "1", content: "원래 + 새로 쓴 문장" }]);
    expect(editor.saves.every((save) => save.content !== "")).toBe(true);
  });

  it("does not resave an untouched previous chapter after it is unloaded", () => {
    const loaded = chapter("1", "원래");
    const baseline = baselineFromChapter(loaded);
    expect(isManuscriptDirty({
      active: chapterStub(loaded),
      baseline,
      title: loaded.title,
      content: "원래",
      contentRich: null,
    })).toBe(false);
  });

  it("keeps saving a deliberately emptied, loaded chapter (existing behaviour)", () => {
    const loaded = chapter("1", "지울 글");
    expect(isManuscriptDirty({
      active: loaded,
      baseline: baselineFromChapter(loaded),
      title: loaded.title,
      content: "",
      contentRich: null,
    })).toBe(true);
  });

  it("treats a loaded blank chapter as loaded", () => {
    const blank = chapter("3", "");
    expect(baselineFromChapter(blank)?.content).toBe("");
    expect(decideChapterSwitch({ next: blank, activeId: "1", baseline: baselineFromChapter(chapter("1", "x")), conflict: false })).toBe("load");
  });
});

describe("decideChapterSwitch", () => {
  const one = chapter("1", "a");
  const baseline = baselineFromChapter(one);

  it("keeps the current chapter when it is already in the editor", () => {
    expect(decideChapterSwitch({ next: one, activeId: "1", baseline, conflict: false })).toBe("keep");
  });

  it("loads the active chapter once its body arrives after a stub mount", () => {
    expect(decideChapterSwitch({ next: one, activeId: "1", baseline: null, conflict: false })).toBe("load");
    expect(decideChapterSwitch({ next: chapterStub(one), activeId: "1", baseline: null, conflict: false })).toBe("wait");
  });

  it("does not switch while a conflict is open", () => {
    expect(decideChapterSwitch({ next: chapter("2", "b"), activeId: "1", baseline, conflict: true })).toBe("blocked");
  });

  it("clears only when something was shown", () => {
    expect(decideChapterSwitch({ next: null, activeId: "1", baseline, conflict: false })).toBe("clear");
    expect(decideChapterSwitch({ next: null, activeId: "", baseline: null, conflict: false })).toBe("keep");
  });

  it("compares rich content structurally", () => {
    expect(richContentEqual(null, undefined)).toBe(true);
    expect(richContentEqual({ type: "doc" }, { type: "doc" })).toBe(true);
    expect(richContentEqual({ type: "doc" }, null)).toBe(false);
  });
});

describe("ManuscriptEditor wiring", () => {
  it("uses the guarded dirty check and switch decision", () => {
    expect(editorSource).toContain("isManuscriptDirty({ active, baseline: editorBaseline");
    expect(editorSource).toContain("decideChapterSwitch({");
    expect(editorSource).not.toContain("content !== active.content");
  });
});
