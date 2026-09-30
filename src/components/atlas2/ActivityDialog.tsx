"use client";

import { useEffect, useState } from "react";
import { client } from "./client";
import { FE15 } from "@/lib/atlas2/studio-copy";
import { Dialog } from "./Dialog";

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
    <Dialog
      title={FE15.activity}
      description="설정 확인과 AI 제안 적용만 기록합니다. 원고 본문은 남기지 않습니다."
      testId="activity-dialog"
      onClose={onClose}
    >
      {events.length === 0 ? (
        <p className="empty-note">아직 기록된 활동이 없습니다.</p>
      ) : (
        <ul className="simple-list activity-list">
          {events.map((event) => (
            <li key={event.id} data-testid="audit-event">
              <div className="simple-list-main">
                <strong>{ACTION_LABEL[event.action] || event.action}</strong>
                <span className="muted">
                  {new Date(event.createdAt).toLocaleString("ko-KR", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                  {" · "}
                  {event.actorId}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}
