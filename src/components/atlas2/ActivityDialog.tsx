"use client";

import { useEffect, useState } from "react";
import { client } from "./client";
import { FE15 } from "@/lib/atlas2/studio-copy";

const ACTION_LABEL: Record<string, string> = {
  "canon.approve": "설정 확인",
  "canon.reject": "설정 아님",
  "canon.retire": "설정 폐기",
  "assist.apply": "문장 적용",
  "review.report": "잘못된 지적 신고",
};

export function ActivityDialog({
  projectId,
  flash,
  onClose,
}: {
  projectId: string;
  flash: (message: string, error?: boolean) => void;
  onClose: () => void;
}) {
  const [events, setEvents] = useState<Array<{
    id: string;
    actorId: string;
    action: string;
    candidateId?: string;
    chapterId?: string;
    rangeHash?: string;
    createdAt: number;
  }>>([]);

  useEffect(() => {
    void client.listAudit(projectId)
      .then((response) => setEvents(response.events))
      .catch((error) => flash(error.message, true));
  }, [projectId, flash]);

  return (
    <div className="studio-dialog" role="dialog" aria-labelledby="activity-title" data-testid="activity-dialog">
      <div className="studio-dialog-card">
        <div className="content-toolbar">
          <h2 id="activity-title">{FE15.activity}</h2>
          <button className="btn btn-sm btn-ghost" onClick={onClose}>닫기</button>
        </div>
        <p className="dock-note">설정 확인과 AI 적용만 남깁니다. 원고 본문은 기록하지 않습니다.</p>
        {events.length === 0 ? (
          <p className="empty-note">아직 활동이 없습니다.</p>
        ) : (
          <ul className="stage-stack">
            {events.map((event) => (
              <li key={event.id} className="bible-item" data-testid="audit-event">
                <div className="t">{ACTION_LABEL[event.action] || event.action}</div>
                <div className="s">
                  {event.actorId} · {new Date(event.createdAt).toLocaleString("ko-KR")}
                  {event.candidateId ? ` · 설정 ${event.candidateId}` : ""}
                  {event.chapterId ? ` · 회차 ${event.chapterId}` : ""}
                  {event.rangeHash ? ` · 범위 ${event.rangeHash.slice(0, 8)}` : ""}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
