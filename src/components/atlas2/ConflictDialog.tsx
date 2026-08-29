"use client";

import { useEffect, useRef } from "react";
import { paragraphDiff } from "@/lib/atlas2/conflict-diff";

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
  const dialogRef = useRef<HTMLDivElement>(null);
  const mergeRef = useRef<HTMLTextAreaElement>(null);
  const rows = paragraphDiff(conflict.localContent, conflict.serverContent);

  useEffect(() => {
    const root = dialogRef.current;
    if (!root) return;
    const focusables = root.querySelectorAll<HTMLElement>("button, textarea, [href], input, select");
    focusables[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.key !== "Tab" || focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, []);

  return (
    <div className="studio-dialog conflict-dialog" role="dialog" aria-modal="true" aria-labelledby="conflict-title" ref={dialogRef}>
      <div className="studio-dialog-card">
        <h2 id="conflict-title">다른 창에서 같은 회차가 수정되었습니다</h2>
        <p>다른 창의 저장과 지금 수정이 겹쳤습니다. 닫기 전에 어느 쪽을 남길지 고르세요.</p>
        {(conflict.localUpdatedAt || conflict.serverUpdatedAt || conflict.localDeviceId || conflict.serverDeviceId) && (
          <p className="dock-note">
            내 수정 {conflict.localUpdatedAt ? new Date(conflict.localUpdatedAt).toLocaleString("ko-KR") : "방금"}
            {conflict.localDeviceId ? ` · ${conflict.localDeviceId.slice(0, 8)}` : ""}
            {" / "}
            서버 {conflict.serverUpdatedAt ? new Date(conflict.serverUpdatedAt).toLocaleString("ko-KR") : `v${conflict.serverVersion}`}
            {conflict.serverDeviceId ? ` · ${conflict.serverDeviceId.slice(0, 8)}` : ""}
          </p>
        )}
        <div className="conflict-diff">
          <section>
            <h3>내 수정본</h3>
            <p className="conflict-title">{conflict.localTitle}</p>
            {rows.map((row, index) => (
              <p key={`l-${index}`} className={row.changed ? "conflict-changed" : undefined}>{row.left || " "}</p>
            ))}
          </section>
          <section>
            <h3>서버본 · v{conflict.serverVersion}</h3>
            <p className="conflict-title">{conflict.serverTitle}</p>
            {rows.map((row, index) => (
              <p key={`r-${index}`} className={row.changed ? "conflict-changed" : undefined}>{row.right || " "}</p>
            ))}
          </section>
        </div>
        <label className="label" htmlFor="conflict-merge">직접 병합</label>
        <textarea id="conflict-merge" ref={mergeRef} className="field" defaultValue={conflict.localContent} aria-label="병합할 원고" />
        <div className="btn-row">
          <button type="button" className="btn btn-primary" onClick={onKeepLocal}>내 수정본 유지</button>
          <button type="button" className="btn" onClick={onUseServer}>서버본 사용</button>
          <button type="button" className="btn" onClick={() => onMerged(mergeRef.current?.value || conflict.localContent)}>직접 병합</button>
          <button type="button" className="btn btn-ghost" onClick={onCopy}>복사</button>
        </div>
      </div>
    </div>
  );
}
