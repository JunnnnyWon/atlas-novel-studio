"use client";

import { useEffect, useState } from "react";
import type { Project } from "@/lib/atlas2/types";
import { chapterDeleteConfirmMessage, nextChapterIdAfterDelete } from "@/lib/atlas2/studio-copy";
import { BatchImporter } from "./BatchImporter";
import { client } from "./client";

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

  useEffect(() => {
    if (project.manuscripts.length === 0) setImporterOpen(true);
  }, [project.manuscripts.length]);

  const removeChapter = async (chapter: { id: string; title: string }) => {
    if (readOnly) return;
    if (!window.confirm(chapterDeleteConfirmMessage(chapter.title))) return;
    const nextId = chapter.id === activeId
      ? nextChapterIdAfterDelete(project.manuscripts.map((item) => item.id), chapter.id)
      : null;
    try {
      const response = await client.deleteChapter(project.id, chapter.id);
      setProject(response.project);
      if (chapter.id === activeId) onDeleted?.(nextId);
    } catch (error) {
      flash((error as Error).message, true);
    }
  };

  return (
    <aside className="chapter-list" aria-label="원고 회차">
      <div className="chapter-list-head">
        <span className="eyebrow">회차</span>
        {!readOnly && <button className="btn btn-sm" onClick={onAdd}>새 회차</button>}
      </div>
      <div className="chapter-list-body">
        {project.manuscripts.map((chapter) => {
          const analyzed = chapter.lastAnalyzedRevisionId
            ? project.manuscriptRevisions.find((revision) => revision.id === chapter.lastAnalyzedRevisionId)
            : null;
          return (
            <div key={chapter.id} className="chapter-item-row">
              <button
                type="button"
                className="chapter-item chapter-item-v2"
                aria-current={chapter.id === activeId}
                onClick={() => onSelect(chapter.id)}
              >
                <strong>{chapter.title}</strong>
                <span>{chapter.content.length.toLocaleString()}자 · {new Date(chapter.updatedAt).toLocaleDateString("ko-KR")}</span>
                <small>{analyzed ? `분석 v${analyzed.version}` : "분석 전"}</small>
              </button>
              {!readOnly && (
                <button
                  type="button"
                  className="icon-command danger chapter-item-delete"
                  title="회차 삭제"
                  aria-label={`${chapter.title} 삭제`}
                  onClick={() => void removeChapter(chapter)}
                >
                  삭제
                </button>
              )}
            </div>
          );
        })}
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
