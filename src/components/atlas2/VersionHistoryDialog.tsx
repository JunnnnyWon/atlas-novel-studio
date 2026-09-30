"use client";

import { useCallback, useEffect, useState } from "react";
import type { ManuscriptRevision } from "@/lib/atlas2/types";
import { characterDelta } from "@/lib/atlas2/inline-diff";
import { formatRevisionTime, revisionReasonLabel, type RevisionSummary } from "@/lib/atlas2/revision-history";
import { client } from "./client";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";

/**
 * Chapter version history. Restoring never loses work: the server keeps the
 * pre-restore text as a new "직접 저장" version, and the editor offers undo.
 */
export function VersionHistoryDialog({
  projectId,
  chapterId,
  chapterTitle,
  currentContent,
  readOnly,
  onClose,
  onSaveNow,
  onRestore,
}: {
  projectId: string;
  chapterId: string;
  chapterTitle: string;
  currentContent: string;
  readOnly: boolean;
  onClose: () => void;
  onSaveNow: () => Promise<boolean>;
  onRestore: (revision: ManuscriptRevision) => Promise<boolean>;
}) {
  const [revisions, setRevisions] = useState<RevisionSummary[] | null>(null);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selected, setSelected] = useState<ManuscriptRevision | null>(null);
  const [previewState, setPreviewState] = useState<"idle" | "loading" | "error">("idle");
  const [working, setWorking] = useState<"save" | "restore" | null>(null);

  const load = useCallback(async () => {
    setError("");
    try {
      const response = await client.listRevisions(projectId, chapterId);
      setRevisions(response.revisions);
      setSelectedId((current) => current && response.revisions.some((item) => item.id === current) ? current : response.revisions[0]?.id ?? null);
    } catch (loadError) {
      setError((loadError as Error).message || "버전 목록을 불러오지 못했습니다.");
      setRevisions([]);
    }
  }, [chapterId, projectId]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!selectedId) {
      setSelected(null);
      return;
    }
    let cancelled = false;
    setPreviewState("loading");
    void client.getRevision(projectId, chapterId, selectedId)
      .then(({ revision }) => {
        if (cancelled) return;
        setSelected(revision);
        setPreviewState("idle");
      })
      .catch(() => { if (!cancelled) setPreviewState("error"); });
    return () => { cancelled = true; };
  }, [chapterId, projectId, selectedId]);

  const saveNow = async () => {
    setWorking("save");
    try {
      if (await onSaveNow()) await load();
    } finally {
      setWorking(null);
    }
  };

  const restore = async () => {
    if (!selected) return;
    setWorking("restore");
    try {
      if (await onRestore(selected)) onClose();
    } finally {
      setWorking(null);
    }
  };

  const delta = selected ? characterDelta(currentContent, selected.content || "") : 0;
  const identical = selected ? (selected.content || "") === currentContent : false;

  return (
    <Dialog
      title="버전 기록"
      description={`${chapterTitle} · 자동 저장과 별도로, 설정 찾기·AI 적용 전후와 직접 저장한 시점이 남습니다.`}
      size="xl"
      testId="version-history"
      onClose={onClose}
      footer={!readOnly ? (
        <>
          <span className="dialog-foot-meta">복원해도 지금 원고는 새 버전으로 남습니다.</span>
          <button type="button" className="btn" onClick={() => void saveNow()} disabled={!!working}>
            {working === "save" ? <span className="spinner" /> : <Icon name="check" />}
            지금 버전 저장
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void restore()}
            disabled={!selected || identical || !!working || previewState !== "idle"}
          >
            {working === "restore" ? <span className="spinner" /> : <Icon name="history" />}
            이 버전으로 복원
          </button>
        </>
      ) : undefined}
    >
      {error && <p className="inline-error" role="alert">{error}</p>}
      {revisions === null ? (
        <div className="version-layout" aria-busy="true"><p className="muted">버전 목록을 불러오는 중</p></div>
      ) : revisions.length === 0 ? (
        <div className="empty-note">
          아직 저장된 버전이 없습니다. <b>지금 버전 저장</b>을 누르면 이 시점의 원고가 남습니다.
          <br />단축키 ⌘S / Ctrl+S로도 저장할 수 있습니다.
        </div>
      ) : (
        <div className="version-layout">
          <ol className="version-list" aria-label="저장된 버전">
            {revisions.map((revision) => (
              <li key={revision.id}>
                <button
                  type="button"
                  className="version-item"
                  aria-current={revision.id === selectedId ? "true" : undefined}
                  onClick={() => setSelectedId(revision.id)}
                >
                  <span className="version-item-time">{formatRevisionTime(revision.createdAt)}</span>
                  <span className="version-item-meta">
                    <span className={`version-reason r-${revision.reason}`}>{revisionReasonLabel(revision.reason)}</span>
                    <span className="num">{revision.characterCount.toLocaleString("ko-KR")}자</span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
          <section className="version-preview" aria-label="선택한 버전 미리보기" aria-busy={previewState === "loading"}>
            {previewState === "error" ? (
              <p className="inline-error" role="alert">이 버전의 본문을 불러오지 못했습니다.</p>
            ) : selected ? (
              <>
                <header className="version-preview-head">
                  <strong>{formatRevisionTime(selected.createdAt)} · {revisionReasonLabel(selected.reason)}</strong>
                  <span className={`version-delta ${identical ? "" : delta > 0 ? "plus" : "minus"}`}>
                    {identical ? "지금 원고와 같음" : `지금보다 ${delta > 0 ? `${delta.toLocaleString("ko-KR")}자 많음` : `${Math.abs(delta).toLocaleString("ko-KR")}자 적음`}`}
                  </span>
                </header>
                <div className="version-preview-body">
                  {(selected.content || "").split("\n").map((line, index) => (
                    <p key={index}>{line || "\u00a0"}</p>
                  ))}
                </div>
              </>
            ) : (
              <p className="muted">왼쪽에서 버전을 고르면 본문을 미리 봅니다.</p>
            )}
          </section>
        </div>
      )}
    </Dialog>
  );
}
