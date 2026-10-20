"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ChapterWorkflowStatus, ManuscriptChapter, Project } from "@/lib/atlas2/types";
import { visibleChapters } from "@/lib/atlas2/source-lifecycle";
import {
  CHAPTER_ROW_HEIGHT_PX,
  CHAPTER_WORKFLOW_LABEL,
  CHAPTER_WORKFLOW_STATUSES,
  chapterListWindow,
  dropIndexFromPointer,
  filterChapters,
} from "@/lib/atlas2/chapter-workflow";
import { chapterDeleteConfirmMessage, nextChapterIdAfterDelete } from "@/lib/atlas2/studio-copy";
import { ONE_FILE_ONE_CHAPTER_GUIDE } from "@/lib/atlas2/manuscript-formats";
import { BatchImporter } from "./BatchImporter";
import { client } from "./client";
import { useConfirm } from "./Confirm";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { Menu, type MenuEntry } from "./Menu";
import { mergeLoadedChapter, mergeProjectMetadata } from "@/lib/atlas2/project-view";

function chapterLength(chapter: ManuscriptChapter) {
  return typeof chapter.content === "string" ? chapter.content.length : chapter.characterCount || 0;
}

/** Studio sidebar: chapter list with search, per-row menu, import and trash entry points. */
export function ChapterList({
  project,
  activeId,
  readOnly,
  onSelect,
  onAdd,
  flash,
  setProject,
  onOpenInbox,
  onDeleted,
  onOpenTrash,
}: {
  project: Project;
  activeId: string;
  readOnly: boolean;
  onSelect: (chapterId: string) => void;
  onAdd: () => void;
  flash: (message: string, error?: boolean) => void;
  setProject: (project: Project) => void;
  onOpenInbox?: () => void;
  onDeleted?: (nextChapterId: string | null) => void;
  onOpenTrash?: () => void;
}) {
  const confirm = useConfirm();
  const [importerOpen, setImporterOpen] = useState(false);
  const [status, setStatus] = useState<ChapterWorkflowStatus | "all">("all");
  const [query, setQuery] = useState("");
  const [scrollTop, setScrollTop] = useState(0);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [viewportHeight, setViewportHeight] = useState(480);
  const listBodyRef = useRef<HTMLDivElement>(null);

  const chapters = visibleChapters(project);
  const trashed = project.manuscripts.filter((chapter) => chapter.deletedAt).length;
  const filtered = useMemo(() => filterChapters(chapters, { status, query }), [chapters, query, status]);
  const windowed = chapterListWindow(filtered, scrollTop, viewportHeight);
  const filtering = Boolean(query.trim()) || status !== "all";

  useEffect(() => {
    const node = listBodyRef.current;
    if (!node) return;
    const sync = () => setViewportHeight(Math.max(node.clientHeight, CHAPTER_ROW_HEIGHT_PX));
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const patchChapter = async (chapter: ManuscriptChapter, patch: Omit<Parameters<typeof client.updateChapter>[2], "baseVersion">) => {
    try {
      const response = await client.updateChapter(project.id, chapter.id, { ...patch, baseVersion: chapter.version });
      setProject({
        ...project,
        manuscripts: project.manuscripts.map((item) => item.id === chapter.id
          ? {
            ...item,
            version: response.chapter.version,
            updatedAt: response.chapter.updatedAt,
            order: response.chapter.order ?? item.order,
            workflowStatus: (response.chapter.workflowStatus as ChapterWorkflowStatus | undefined) || item.workflowStatus,
            targetCharacters: response.chapter.targetCharacters ?? item.targetCharacters,
            deadlineAt: response.chapter.deadlineAt ?? item.deadlineAt,
            publishedAt: response.chapter.publishedAt ?? item.publishedAt,
            povCharacter: response.chapter.povCharacter ?? item.povCharacter,
            chapterGoal: response.chapter.chapterGoal ?? item.chapterGoal,
            authorNote: response.chapter.authorNote ?? item.authorNote,
            hookNote: response.chapter.hookNote ?? item.hookNote,
          }
          : item),
      });
    } catch (error) {
      flash((error as Error).message, true);
    }
  };

  const removeChapter = async (chapter: { id: string; title: string }) => {
    if (readOnly) return;
    const ok = await confirm({
      title: "회차 삭제",
      body: `${chapterDeleteConfirmMessage(chapter.title)} 휴지통에서 되돌릴 수 있습니다.`,
      confirmLabel: "휴지통으로 옮기기",
      danger: true,
    });
    if (!ok) return;
    const nextId = chapter.id === activeId
      ? nextChapterIdAfterDelete(visibleChapters(project).map((item) => item.id), chapter.id)
      : null;
    try {
      const response = await client.deleteChapter(project.id, chapter.id);
      setProject(response.project);
      flash("회차를 휴지통으로 옮겼습니다.");
      if (chapter.id === activeId) onDeleted?.(nextId);
    } catch (error) {
      flash((error as Error).message, true);
    }
  };

  const dropOn = async (target: ManuscriptChapter) => {
    if (!draggingId || draggingId === target.id || readOnly) return;
    const source = filtered.find((chapter) => chapter.id === draggingId) || chapters.find((chapter) => chapter.id === draggingId);
    setDraggingId(null);
    if (!source) return;
    await patchChapter(source, { order: target.order });
    // A move renumbers every chapter; reload the order instead of patching one row.
    try {
      const latest = await client.getProject(project.id);
      setProject(mergeProjectMetadata(project, latest.project));
    } catch {
      // The next load shows the saved order.
    }
  };

  const mergeWithNext = async (chapter: ManuscriptChapter) => {
    const next = chapters.find((item) => item.order === chapter.order + 1);
    if (!next) {
      flash("바로 다음 회차만 합칠 수 있습니다.", true);
      return;
    }
    const ok = await confirm({
      title: "다음 회차와 합치기",
      body: `"${chapter.title}" 뒤에 "${next.title}"의 본문을 이어 붙여 한 회차로 만듭니다.`,
      confirmLabel: "합치기",
    });
    if (!ok) return;
    try {
      const response = await client.mergeChapters(project.id, chapter.id, next.id);
      const loaded = await client.getChapter(project.id, chapter.id);
      setProject(mergeLoadedChapter(mergeProjectMetadata(project, response.project), loaded.chapter, false));
      flash("이웃 회차를 합쳤습니다.");
    } catch (error) {
      flash((error as Error).message, true);
    }
  };

  const rowMenu = (chapter: ManuscriptChapter): MenuEntry[] => {
    const current = chapter.workflowStatus || "draft";
    const canMerge = chapters.some((item) => item.order === chapter.order + 1);
    return [
      { heading: "상태" },
      ...CHAPTER_WORKFLOW_STATUSES.map((item) => ({
        label: CHAPTER_WORKFLOW_LABEL[item],
        icon: item === current ? "check" as const : undefined,
        hint: item === current ? "현재" : undefined,
        onSelect: () => { if (item !== current) void patchChapter(chapter, { workflowStatus: item }); },
      })),
      { separator: true },
      { label: "다음 회차와 합치기", disabled: !canMerge, testId: "merge-next-chapter", onSelect: () => void mergeWithNext(chapter) },
      { label: "회차 삭제", danger: true, testId: "chapter-item-delete", onSelect: () => void removeChapter(chapter) },
    ];
  };

  return (
    <aside className="chapter-list" aria-label="원고 회차">
      <div className="chapter-list-head">
        <h2>회차 <span className="count">{chapters.length}</span></h2>
        {!readOnly && (
          <button type="button" className="icon-command" onClick={onAdd} aria-label="새 회차" title="새 회차">
            <Icon name="plus" />
          </button>
        )}
      </div>
      {chapters.length > 3 && (
        <div className="chapter-list-filters">
          <label className="chapter-search">
            <Icon name="search" />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="회차 찾기" aria-label="회차 검색" />
          </label>
          <select className="chapter-filter" value={status} onChange={(event) => setStatus(event.target.value as ChapterWorkflowStatus | "all")} aria-label="회차 상태">
            <option value="all">전체</option>
            {CHAPTER_WORKFLOW_STATUSES.map((item) => (
              <option key={item} value={item}>{CHAPTER_WORKFLOW_LABEL[item]}</option>
            ))}
          </select>
        </div>
      )}
      <div
        ref={listBodyRef}
        className="chapter-list-body"
        data-testid="chapter-list-body"
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          const index = dropIndexFromPointer(scrollTop, event.clientY, event.currentTarget.getBoundingClientRect().top, filtered.length);
          const target = filtered[index];
          if (target) void dropOn(target);
        }}
      >
        <div style={{ height: windowed.height, position: "relative" }}>
          <div style={{ transform: `translateY(${windowed.offsetY}px)` }}>
            {filtered.slice(windowed.start, windowed.end).map((chapter) => {
              const active = chapter.id === activeId;
              const status = chapter.workflowStatus || "draft";
              return (
                <div
                  key={chapter.id}
                  className="chapter-item-row"
                  data-active={active ? "true" : undefined}
                  data-dragging={draggingId === chapter.id ? "true" : undefined}
                  style={{ height: CHAPTER_ROW_HEIGHT_PX }}
                  draggable={!readOnly && !filtering}
                  onDragStart={() => setDraggingId(chapter.id)}
                  onDragEnd={() => setDraggingId(null)}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={() => void dropOn(chapter)}
                >
                  <button
                    type="button"
                    className="chapter-item"
                    aria-current={active ? "page" : undefined}
                    title={chapter.title}
                    onClick={() => onSelect(chapter.id)}
                  >
                    <strong>{chapter.title}</strong>
                    <span className="chapter-item-meta">
                      <span className={`chapter-status s-${status}`}>{CHAPTER_WORKFLOW_LABEL[status]}</span>
                      <span className="num">
                        {chapterLength(chapter).toLocaleString("ko-KR")}자
                        {chapter.targetCharacters ? ` / ${chapter.targetCharacters.toLocaleString("ko-KR")}` : ""}
                      </span>
                    </span>
                  </button>
                  {!readOnly && (
                    <div className="chapter-item-actions">
                      <Menu
                        items={rowMenu(chapter)}
                        ariaLabel={`${chapter.title} 회차 메뉴`}
                        triggerClassName="icon-command"
                        align="end"
                      >
                        <Icon name="more" />
                      </Menu>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        {chapters.length === 0 && (
          <div className="chapter-list-empty">
            {readOnly
              ? "아직 작성된 회차가 없습니다."
              : "아직 회차가 없습니다. 새 회차를 만들거나 원고 파일을 가져오세요. 파일을 가져오는 중이면 여기에 회차가 나타납니다."}
          </div>
        )}
        {chapters.length > 0 && filtered.length === 0 && (
          <div className="chapter-list-empty">조건에 맞는 회차가 없습니다.</div>
        )}
      </div>
      <div className="chapter-list-foot">
        {!readOnly && (
          <button type="button" className="sidebar-link" onClick={() => setImporterOpen(true)}>
            <Icon name="upload" />
            파일로 회차 추가
          </button>
        )}
        {onOpenTrash && (
          <button type="button" className="sidebar-link" onClick={onOpenTrash}>
            <Icon name="archive" />
            휴지통{trashed > 0 ? <span className="count">{trashed}</span> : null}
          </button>
        )}
      </div>
      {importerOpen && (
        <Dialog
          title="파일로 회차 추가"
          description={ONE_FILE_ONE_CHAPTER_GUIDE}
          size="lg"
          onClose={() => setImporterOpen(false)}
        >
          <BatchImporter
            project={project}
            setProject={setProject}
            destination="manuscript"
            readOnly={readOnly}
            flash={flash}
            onCandidatesFound={onOpenInbox}
            embedded
          />
        </Dialog>
      )}
    </aside>
  );
}
