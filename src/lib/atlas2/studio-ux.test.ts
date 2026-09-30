import { readFileSync } from "node:fs";
import { readAppStyles } from "./test-helpers/styles";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { approvedCanonFacts, groupCanonByTitle, searchBibleGroups } from "./bible-index";
import { extractEntityName, isGenericCanonTitle, sanitizeCanonTitle } from "./canon-title";
import { formatSourceCitation, paragraphIndexAt } from "./citation";
import { isOverviewWritten, shouldAutoSuggestOverview } from "./overview-status";
import { extractMessages } from "./prompts";
import { candidateStatusLabel, nextChapterIdAfterDelete, parseStudioTheme, pendingCanonCount } from "./studio-copy";
import { parseStudioSearch, resolveStudioChapterId, studioHref, studioPath } from "./studio-url";
import type { CanonCandidate } from "./types";

const here = dirname(fileURLToPath(import.meta.url));
const chapterListSource = readFileSync(join(here, "../../components/atlas2/ChapterList.tsx"), "utf8");

function fact(partial: Partial<CanonCandidate> & Pick<CanonCandidate, "id" | "title" | "statement">): CanonCandidate {
  return {
    kind: "character",
    tags: [],
    confidence: 1,
    confidenceSource: "local",
    evidence: [],
    status: "approved",
    origin: "local",
    createdAt: 1,
    updatedAt: 1,
    ...partial,
  };
}

describe("overview written rule", () => {
  it("is false when overview is empty and there is no logline or premise", () => {
    expect(isOverviewWritten({ overviewStatus: "empty", logline: "", premise: "  " })).toBe(false);
    expect(isOverviewWritten({ overviewStatus: "generating", logline: "", premise: "" })).toBe(false);
  });

  it("is true when the author saved the overview or wrote logline/premise", () => {
    expect(isOverviewWritten({ overviewStatus: "ready", logline: "", premise: "" })).toBe(true);
    expect(isOverviewWritten({ overviewStatus: "empty", logline: "한 줄", premise: "" })).toBe(true);
    expect(isOverviewWritten({ overviewStatus: "suggested", logline: "", premise: "전제" })).toBe(true);
  });

  it("does not auto-suggest overview until a manuscript has enough text", () => {
    expect(shouldAutoSuggestOverview({
      creationMode: "manuscript",
      overviewStatus: "empty",
      manuscripts: [{ content: "" }],
    })).toBe(false);
    expect(shouldAutoSuggestOverview({
      creationMode: "manuscript",
      overviewStatus: "empty",
      manuscripts: [{ content: "잿빛 안개가 탑을 휘감았다." }],
    })).toBe(true);
  });
});

describe("studio URL helpers", () => {
  it("builds chapter and panel URLs without empty search keys", () => {
    expect(studioPath("p1", null)).toBe("/w/p1");
    expect(studioPath("p1", "c1")).toBe("/w/p1/c1");
    expect(studioHref("p1", "c1")).toBe("/w/p1/c1");
    expect(studioHref("p1", "c1", { panel: "canon", inbox: true, focus: true }))
      .toBe("/w/p1/c1?panel=canon&inbox=1&focus=1");
    expect(studioHref("p1", null, { panel: null, inbox: false })).toBe("/w/p1");
  });

  it("parses dock/inbox/focus search params and ignores unknown panels", () => {
    expect(parseStudioSearch(new URLSearchParams("panel=ask&inbox=1"))).toEqual({
      panel: "ask",
      inbox: true,
      focus: false,
    });
    expect(parseStudioSearch(new URLSearchParams("panel=assist&inbox=1"))).toEqual({
      panel: "assist",
      inbox: true,
      focus: false,
    });
    expect(parseStudioSearch(new URLSearchParams("panel=approve&focus=1"))).toEqual({
      panel: null,
      inbox: false,
      focus: true,
    });
    expect(parseStudioSearch(new URLSearchParams("panel=notes"))).toEqual({
      panel: null,
      inbox: false,
      focus: false,
    });
    expect(parseStudioSearch(new URLSearchParams("panel=chapters"))).toEqual({
      panel: "chapters",
      inbox: false,
      focus: false,
    });
  });

  it("resolves a missing chapter to the first manuscript", () => {
    expect(resolveStudioChapterId([{ id: "a" }, { id: "b" }], "missing")).toBe("a");
    expect(resolveStudioChapterId([{ id: "a" }, { id: "b" }], "b")).toBe("b");
    expect(resolveStudioChapterId([], "x")).toBeNull();
  });
});

describe("bible grouping and search", () => {
  it("groups approved facts by title so a name search finds the entity", () => {
    const facts = [
      fact({ id: "1", title: "세린", statement: "세린은 기록관이다.", kind: "character" }),
      fact({ id: "2", title: "세린", statement: "세린은 잿빛 지도를 본다.", kind: "knowledge" }),
      fact({ id: "3", title: "사건", statement: "문이 열렸다.", kind: "event", status: "pending" }),
      fact({ id: "4", title: "인물", statement: "세린의 동료가 등장한다.", kind: "character" }),
    ];
    const approved = approvedCanonFacts(facts);
    const groups = groupCanonByTitle(approved);
    expect(groups.map((group) => group.title).sort()).toEqual(["세린", "인물"]);
    expect(searchBibleGroups(groups, "세린").map((group) => group.title).sort()).toEqual(["세린", "인물"]);
    expect(searchBibleGroups(groups, "세린", "character").every((group) => group.facts.every((item) => item.kind === "character"))).toBe(true);
  });
});

describe("inbox and naming helpers", () => {
  it("counts pending canon and uses studio action labels", () => {
    expect(pendingCanonCount([
      { status: "pending" },
      { status: "pending" },
      { status: "approved" },
      { status: "rejected" },
    ])).toBe(2);
    expect(candidateStatusLabel("pending")).toBe("확인 대기");
    expect(candidateStatusLabel("approved")).toBe("확인됨");
    expect(candidateStatusLabel("rejected")).toBe("아님");
  });
});

describe("canon titles", () => {
  it("rejects kind-as-title labels and prefers a proper noun", () => {
    expect(isGenericCanonTitle("인물")).toBe(true);
    expect(isGenericCanonTitle("지식 상태")).toBe(true);
    expect(isGenericCanonTitle("세린")).toBe(false);
    expect(sanitizeCanonTitle("인물", "세린은 기록관이다.")).toBe("세린");
    expect(extractEntityName("윤서와 민호의 관계는 오랜 친구이자 경쟁자다.")).toBe("윤서와 민호");
    expect(sanitizeCanonTitle("관계", "윤서와 민호의 관계는 오랜 친구이자 경쟁자다.")).toBe("윤서와 민호");
    expect(extractEntityName("손끝이 문고리에 닿은 그때였다.")).toBeNull();
    expect(extractEntityName("오래전 스쳐 지나간 이름.")).toBeNull();
    expect(extractEntityName("병이 다였다.")).toBeNull();
  });
});

describe("writer citation copy", () => {
  it("prefers chapter · paragraph over raw character offsets when cheap to derive", () => {
    expect(paragraphIndexAt("첫 문단\n\n둘째 문단", 12)).toBe(2);
    expect(formatSourceCitation({
      label: "1화 · 분석본 v2",
      start: 12,
      end: 20,
      sourceText: "첫 문단입니다.\n\n둘째 문단입니다.",
    })).toBe("1화 · 2번째 문단");
    expect(formatSourceCitation({
      label: "작품 개요",
      start: 0,
      end: 12,
      sourceText: "한 줄: 한서아가 자리를 되찾으려 한다.",
    })).toBe("개요");
    expect(paragraphIndexAt("첫 줄\n둘째 줄", 6)).toBe(2);
  });
});

describe("canon extraction prompt titles", () => {
  it("requires a proper noun and forbids kind-as-title labels", () => {
    const text = extractMessages("1화", [{ id: "s1", text: "세린은 기록관이다." }])
      .map((message) => message.content)
      .join("\n");
    expect(text).toContain("고유명사");
    expect(text).toMatch(/인물(?:의)? 이름/);
    expect(text).not.toContain("짧은 라벨");
  });
});

describe("FE-15 studio copy", () => {
  it("ships the writer-facing labels in the studio chrome", () => {
    const studioSource = readFileSync(join(here, "../../components/atlas2/Studio.tsx"), "utf8");
    const editorSource = readFileSync(join(here, "../../components/atlas2/ManuscriptEditor.tsx"), "utf8");
    const dockSource = readFileSync(join(here, "../../components/atlas2/Dock.tsx"), "utf8");
    expect(studioSource).toContain("FE15.addNote");
    expect(studioSource).toContain("FE15.submissionPack");
    expect(studioSource).toContain("FE15.membersSoon");
    expect(studioSource).toContain("FE15.activity");
    expect(studioSource).toContain("저장하지 않은 개요가 있습니다");
    expect(studioSource).toContain("permanent-delete-chapter");
    expect(studioSource).not.toContain("준비 중");
    expect(dockSource).toContain("FE15.sidePanel");
    expect(studioSource).toContain("data-testid=\"studio-side-panel\"");
    expect(studioSource).toContain("data-testid=\"studio-sidebar-toggle\"");
    expect(studioSource).toContain("<ChapterList");
    expect(dockSource).not.toContain("DockLauncher");
    expect(studioSource).not.toContain("studio-fab");
    expect(studioSource).not.toContain("window.confirm");
    expect(studioSource).not.toContain("studio-dock-tabs");
    expect(studioSource).not.toContain("chapter-switcher");
    expect(studioSource).not.toContain("▾");
    expect(studioSource).not.toContain("studio-side-panel-btn");
    expect(editorSource).not.toContain("studio-side-panel-status");
    expect(editorSource).not.toContain("writing-head");
    expect(editorSource).toContain("manuscript-placeholder");
    expect(dockSource).toContain("<DockTabs");
    expect(editorSource).toContain("문장 다듬기");
    expect(editorSource).toContain("data-testid=\"assist-undo\"");
    expect(editorSource).toContain("data-testid=\"primary-toolbar\"");
    expect(editorSource).toContain("잘못된 지적 신고");
    expect(editorSource).toContain("contentRich");
    expect(editorSource).not.toContain("note-from-selection");
    expect(editorSource).not.toContain("note-gutter-anchor");
    expect(dockSource).not.toContain("label: \"댓글\"");
    expect(dockSource).toContain("설정·연속성 점검");
    expect(dockSource).toContain("이 결과 지우기");
    expect(dockSource).toContain("review-excerpt");
    expect(dockSource).toContain("AskAnswerBody");
    expect(dockSource).not.toContain("prose prose-compact cite-jump");
  });
});

describe("studio theme and chapter delete helpers", () => {
  it("parses stored theme values with light as the default", () => {
    expect(parseStudioTheme("dark")).toBe("dark");
    expect(parseStudioTheme("light")).toBe("light");
    expect(parseStudioTheme(null)).toBe("light");
    expect(parseStudioTheme("other")).toBe("light");
  });

  it("moves to the next or previous chapter after a delete", () => {
    expect(nextChapterIdAfterDelete(["a", "b", "c"], "b")).toBe("c");
    expect(nextChapterIdAfterDelete(["a", "b", "c"], "c")).toBe("b");
    expect(nextChapterIdAfterDelete(["a"], "a")).toBeNull();
  });

  it("exposes a chapter list delete control that calls deleteChapter", () => {
    expect(chapterListSource).toContain("deleteChapter");
    expect(chapterListSource).toContain("회차 삭제");
    expect(chapterListSource).toContain("chapter-item-delete");
    expect(chapterListSource).toContain("mergeChapters");
    expect(chapterListSource).toContain("다음 회차와 합치기");
    expect(chapterListSource).toContain("chapter-item-actions");
    expect(chapterListSource).toContain("useConfirm");
    expect(chapterListSource).not.toContain("window.confirm");
    expect(chapterListSource).toContain("data-active");
    expect(chapterListSource).toContain("title={chapter.title}");
  });
});

describe("writing compose and chapter list width", () => {
  it("merges chapter title and save state into the studio topbar", () => {
    const studioSource = readFileSync(join(here, "../../components/atlas2/Studio.tsx"), "utf8");
    const editorSource = readFileSync(join(here, "../../components/atlas2/ManuscriptEditor.tsx"), "utf8");
    const dockSource = readFileSync(join(here, "../../components/atlas2/Dock.tsx"), "utf8");
    const cssSource = readAppStyles();
    expect(studioSource).toContain("chapter-title-input");
    expect(studioSource).toContain("save-indicator-v2");
    expect(studioSource).toContain("onWritingChrome");
    expect(editorSource).not.toContain("className=\"writing-head\"");
    expect(editorSource).not.toContain("studio-empty-tip");
    expect(dockSource).toContain("className=\"dock-tabs\"");
    expect(dockSource).toContain("className=\"dock-chrome\"");
    expect(dockSource).toContain("short: \"점검\"");
    expect(dockSource).not.toContain("studio-dock-tabs");
    expect(cssSource).toContain(".studio-shell");
    expect(cssSource).toContain(".manuscript-placeholder");
    expect(cssSource).toContain(".studio-title-sep");
  });

  it("keeps AI tools docked while the manuscript scrolls", () => {
    const editorSource = readFileSync(join(here, "../../components/atlas2/ManuscriptEditor.tsx"), "utf8");
    const dockSource = readFileSync(join(here, "../../components/atlas2/Dock.tsx"), "utf8");
    const cssSource = readAppStyles();
    expect(editorSource).toContain("writing-compose");
    expect(cssSource).toContain(".writing-compose");
    expect(cssSource).toMatch(/\.studio-root \.writing-surface \{[\s\S]*?overflow: hidden;/);
    expect(cssSource).toMatch(/\.studio-root \{[\s\S]*?height: 100dvh;/);
    expect(editorSource).toContain("writing-assist-dock");
    expect(editorSource).toContain("onOpenAssistPanel");
    expect(dockSource).toContain("AssistResultPanel");
    expect(dockSource).toContain("다듬기");
    expect(readFileSync(join(here, "../../components/atlas2/AssistResultPanel.tsx"), "utf8")).toContain("data-testid=\"assist-dismiss\"");
    expect(cssSource).toMatch(/\.writing-assist-dock \{[\s\S]*?position: absolute;/);
  });

  it("gives chapter titles enough sidebar width to stay readable", () => {
    const cssSource = readAppStyles();
    expect(cssSource).toContain("--sidebar-w: 272px");
    expect(cssSource).toMatch(/\.chapter-item strong \{[\s\S]*?text-overflow: ellipsis;/);
  });

  it("keeps the toolbar compact and moves save points into version history", () => {
    const editorSource = readFileSync(join(here, "../../components/atlas2/ManuscriptEditor.tsx"), "utf8");
    const cssSource = readAppStyles();
    expect(editorSource).toContain("writing-status-band");
    expect(editorSource).toContain("data-testid=\"writing-status-band\"");
    expect(editorSource).not.toContain("className=\"writing-footer\"");
    expect(editorSource).toContain("assist-undo-toast");
    expect(editorSource).toContain("<VersionHistoryDialog");
    expect(editorSource).toContain("버전 기록");
    expect(editorSource).toContain('data-testid="restore-undo"');
    expect(editorSource).not.toContain("project.manuscriptRevisions");
    expect(editorSource).toContain('role="group" aria-label="표시 설정"');
    expect(editorSource).toContain('role="group" aria-label="서식"');
    expect(editorSource).not.toContain("manuscript-resize-handle");
    const historySource = readFileSync(join(here, "../../components/atlas2/VersionHistoryDialog.tsx"), "utf8");
    expect(historySource).toContain("client.getRevision");
    expect(historySource).toContain("지금 버전 저장");
    expect(historySource).toContain("이 버전으로 복원");
    expect(editorSource).not.toContain("checkpoint-popover");
    expect(editorSource).not.toContain("toolbar-popover");
    expect(editorSource).not.toContain('role="dialog" aria-label="저장 지점"');
    expect(editorSource).not.toContain('role="dialog" aria-label="표시 설정"');
    expect(editorSource).not.toContain('role="dialog" aria-label="서식"');
    expect(editorSource).toContain("selection-tools-float");
    expect(editorSource).not.toContain("data-testid=\"note-from-selection\"");
    expect(cssSource).toContain(".writing-status-band");
    expect(cssSource).toContain("min-height: 40px");
    expect(cssSource).toMatch(/\.manuscript-page \{[\s\S]*?max-width: calc\(var\(--measure-manuscript\)/);
  });

  it("docks the assistant as a column on desktop and a bottom sheet on mobile", () => {
    const cssSource = readAppStyles();
    const dockSource = readFileSync(join(here, "../../components/atlas2/Dock.tsx"), "utf8");
    const studioSource = readFileSync(join(here, "../../components/atlas2/Studio.tsx"), "utf8");
    expect(cssSource).toContain("--assistant-w: 392px");
    expect(cssSource).toMatch(/@media \(max-width: 859px\) \{[\s\S]*?\.studio-assistant \{[\s\S]*?height: min\(82dvh, 720px\);/);
    expect(cssSource).not.toContain(".studio-fab");
    expect(dockSource).toContain("dock-handle");
    expect(dockSource).not.toContain("{ key: \"chapters\"");
    expect(dockSource).toContain("role=\"tablist\"");
    expect(dockSource).not.toContain("label: \"댓글\"");
    expect(studioSource).toContain("search.panel !== \"chapters\"");
    expect(studioSource).toContain("onOpenAssistPanel");
  });
});

describe("manuscript notes chrome", () => {
  it("does not ship a comment composer in the writing column", () => {
    const editorSource = readFileSync(join(here, "../../components/atlas2/ManuscriptEditor.tsx"), "utf8");
    const dockSource = readFileSync(join(here, "../../components/atlas2/Dock.tsx"), "utf8");
    const cssSource = readAppStyles();
    expect(editorSource).not.toContain("ManuscriptNotes");
    expect(editorSource).not.toContain("manuscript-note-body");
    expect(dockSource).not.toContain("ManuscriptNotes");
    expect(cssSource).not.toContain(".manuscript-notes");
    expect(cssSource).toMatch(/\.tiptap-manuscript \.ProseMirror \{[\s\S]*?padding-block: var\(--space-10\) 30vh;/);
  });
});

describe("writer-facing text", () => {
  it("never shows the internal term canon", async () => {
    const { writerText } = await import("./studio-copy");
    expect(writerText("초안이 canon과 충돌: 김민아는 범인을 모르는데")).toBe("초안이 설정과 충돌: 김민아는 범인을 모르는데");
    expect(writerText("승인된 canon에는 근거가 없습니다")).toBe("확인한 설정에는 근거가 없습니다");
    expect(writerText("새 설정이라면 canon으로 등록하세요.")).toBe("새 설정이라면 설정집에 등록하세요.");
    expect(writerText("Canon check")).toBe("설정 check");
    expect(writerText(undefined)).toBe("");
  });
});
