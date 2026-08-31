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
import { BatchImporter } from "./BatchImporter";
import { client } from "./client";
import { mergeLoadedChapter, mergeProjectMetadata } from "@/lib/atlas2/project-view";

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
}) {
  const [importerOpen, setImporterOpen] = useState(project.manuscripts.length === 0);
  const [status, setStatus] = useState<ChapterWorkflowStatus | "all">("all");
  const [query, setQuery] = useState("");
  const [scrollTop, setScrollTop] = useState(0);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [viewportHeight, setViewportHeight] = useState(480);
  const listBodyRef = useRef<HTMLDivElement>(null);

  const chapters = visibleChapters(project);
  const filtered = useMemo(() => filterChapters(chapters, { status, query }), [chapters, query, status]);
  const windowed = chapterListWindow(filtered, scrollTop, viewportHeight);

  useEffect(() => {
    const node = listBodyRef.current;
    if (!node) return;
    const sync = () => setViewportHeight(Math.max(node.clientHeight, CHAPTER_ROW_HEIGHT_PX));
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (chapters.length === 0) setImporterOpen(true);
  }, [chapters.length]);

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
    if (!window.confirm(chapterDeleteConfirmMessage(chapter.title))) return;
    const nextId = chapter.id === activeId
      ? nextChapterIdAfterDelete(visibleChapters(project).map((item) => item.id), chapter.id)
      : null;
    try {
      const response = await client.deleteChapter(project.id, chapter.id);
      setProject(response.project);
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
  };

  const mergeWithNext = async (chapter: ManuscriptChapter) => {
    const next = filtered.find((item) => item.order === chapter.order + 1);
    if (!next) {
      flash("바로 다음 회차만 합칠 수 있습니다.", true);
      return;
    }
    if (!window.confirm(`"${chapter.title}"와 "${next.title}"를 한 회차로 합칠까요?`)) return;
    try {
      const response = await client.mergeChapters(project.id, chapter.id, next.id);
      const loaded = await client.getChapter(project.id, chapter.id);
      setProject(mergeLoadedChapter(mergeProjectMetadata(project, response.project), loaded.chapter, false));
      flash("이웃 회차를 합쳤습니다.");
    } catch (error) {
      flash((error as Error).message, true);
    }
  };

  return (
    <aside className="chapter-list" aria-label="원고 회차">
      <div className="chapter-list-head">
        <span className="eyebrow">회차 {filtered.length}</span>
        {!readOnly && <button className="btn btn-sm" onClick={onAdd}>새 회차</button>}
      </div>
      <div className="chapter-list-filters">
        <input className="field" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="회차 제목" aria-label="회차 검색" />
        <select className="field" value={status} onChange={(event) => setStatus(event.target.value as ChapterWorkflowStatus | "all")} aria-label="회차 상태">
          <option value="all">모든 상태</option>
          {CHAPTER_WORKFLOW_STATUSES.map((item) => (
            <option key={item} value={item}>{CHAPTER_WORKFLOW_LABEL[item]}</option>
          ))}
        </select>
      </div>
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
              const canMerge = filtered.some((item) => item.order === chapter.order + 1);
              return (
                <div
                  key={chapter.id}
                  className="chapter-item-row"
                  data-active={chapter.id === activeId ? "true" : undefined}
                  style={{ height: CHAPTER_ROW_HEIGHT_PX }}
                  draggable={!readOnly}
                  onDragStart={() => setDraggingId(chapter.id)}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={() => void dropOn(chapter)}
                >
                  <button
                    type="button"
                    className="chapter-item chapter-item-v2"
                    aria-current={chapter.id === activeId}
                    title={chapter.title}
                    onClick={() => onSelect(chapter.id)}
                  >
                    <strong>{chapter.title}</strong>
                    <span>
                      {CHAPTER_WORKFLOW_LABEL[chapter.workflowStatus || "draft"]}
                      {" · "}
                      {typeof chapter.content === "string" ? chapter.content.length.toLocaleString() : (chapter.characterCount || 0).toLocaleString()}자
                      {chapter.targetCharacters ? ` / ${chapter.targetCharacters.toLocaleString()}` : ""}
                    </span>
                  </button>
                  {!readOnly && (
                    <div className="chapter-item-actions">
                      <select
                        className="chapter-status-select"
                        aria-label={`${chapter.title} 상태`}
                        value={chapter.workflowStatus || "draft"}
                        onChange={(event) => void patchChapter(chapter, { workflowStatus: event.target.value as ChapterWorkflowStatus })}
                      >
                        {CHAPTER_WORKFLOW_STATUSES.map((item) => (
                          <option key={item} value={item}>{CHAPTER_WORKFLOW_LABEL[item]}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="icon-command danger chapter-item-delete"
                        title="회차 삭제"
                        aria-label={`${chapter.title} 삭제`}
                        onClick={() => void removeChapter(chapter)}
                      >
                        ×
                      </button>
                      {canMerge ? (
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost chapter-item-merge"
                          data-testid="merge-next-chapter"
                          title="다음 회차와 합치기"
                          aria-label="다음 회차와 합치기"
                          onClick={() => void mergeWithNext(chapter)}
                        >
                          합치기
                        </button>
                      ) : (
                        <span className="chapter-item-merge-slot" aria-hidden="true" />
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        {project.manuscripts.length === 0 && (
          <div className="empty-note">
            {readOnly
              ? "아직 작성된 회차가 없습니다."
              : "파일을 가져오는 중이면 이 목록에 회차가 나타납니다. 아니면 새 회차를 만드세요."}
          </div>
        )}
        {!readOnly && (
          <div className="chapter-importer">
            <button className="btn btn-sm btn-ghost" aria-expanded={importerOpen} onClick={() => setImporterOpen((value) => !value)}>
              파일로 회차 추가
            </button>
            {importerOpen && (
              <BatchImporter
                project={project}
                setProject={setProject}
                destination="manuscript"
                readOnly={readOnly}
                flash={flash}
                onCandidatesFound={onOpenInbox}
              />
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
