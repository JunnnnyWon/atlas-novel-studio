"use client";

import { useRef } from "react";
import { paragraphDiff } from "@/lib/atlas2/conflict-diff";
import { Dialog } from "./Dialog";

export type ConflictSides = {
  recoveryDraftId?: string;
  localTitle: string;
  localContent: string;
  serverTitle: string;
  serverContent: string;
  serverVersion: number;
  localUpdatedAt?: number;
  serverUpdatedAt?: number;
  localDeviceId?: string;
  serverDeviceId?: string;
};

function when(timestamp?: number) {
  return timestamp ? new Date(timestamp).toLocaleString("ko-KR", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "방금";
}

/** Must be resolved: no Escape, no backdrop close. */
export function ConflictDialog({
  conflict,
  onKeepLocal,
  onUseServer,
  onMerged,
  onCopy,
}: {
  conflict: ConflictSides;
  onKeepLocal: () => void;
  onUseServer: () => void;
  onMerged: (content: string) => void;
  onCopy: () => void;
}) {
  const mergeRef = useRef<HTMLTextAreaElement>(null);
  const rows = paragraphDiff(conflict.localContent, conflict.serverContent);
  const changed = rows.filter((row) => row.changed).length;

  return (
    <Dialog
      title="다른 창에서 같은 회차가 수정되었습니다"
      description={`두 곳의 수정이 겹쳤습니다. 어느 쪽을 남길지 고르세요. 다른 문단 ${changed}곳을 빨간색으로 표시했습니다.`}
      size="xl"
      className="conflict-dialog"
      dismissible={false}
      onClose={() => undefined}
      footer={(
        <>
          <button type="button" className="btn btn-ghost" onClick={onCopy}>내 수정본 복사</button>
          <button type="button" className="btn" onClick={onUseServer}>다른 창 버전 사용</button>
          <button type="button" className="btn btn-primary" onClick={onKeepLocal} data-autofocus="">내 수정본 유지</button>
        </>
      )}
    >
      <div className="conflict-diff">
        <section>
          <header className="conflict-side-head">
            <strong>내 수정본</strong>
            <span className="muted">{when(conflict.localUpdatedAt)}{conflict.localDeviceId ? ` · 기기 ${conflict.localDeviceId.slice(0, 6)}` : ""}</span>
          </header>
          <div className="conflict-body">
            <p className="conflict-title">{conflict.localTitle}</p>
            {rows.map((row, index) => (
              <p key={`l-${index}`} className={row.changed ? "conflict-changed" : undefined}>{row.left || "\u00a0"}</p>
            ))}
          </div>
        </section>
        <section>
          <header className="conflict-side-head">
            <strong>다른 창 버전 · v{conflict.serverVersion}</strong>
            <span className="muted">{when(conflict.serverUpdatedAt)}</span>
          </header>
          <div className="conflict-body">
            <p className="conflict-title">{conflict.serverTitle}</p>
            {rows.map((row, index) => (
              <p key={`r-${index}`} className={row.changed ? "conflict-changed" : undefined}>{row.right || "\u00a0"}</p>
            ))}
          </div>
        </section>
      </div>
      <details className="form-section">
        <summary className="form-section-head"><h3>직접 합치기</h3></summary>
        <div className="form-section-body">
          <textarea id="conflict-merge" ref={mergeRef} className="field conflict-merge" defaultValue={conflict.localContent} aria-label="병합할 원고" />
          <div className="btn-row form-actions">
            <button type="button" className="btn" onClick={() => onMerged(mergeRef.current?.value || conflict.localContent)}>합친 내용으로 저장</button>
          </div>
        </div>
      </details>
    </Dialog>
  );
}
