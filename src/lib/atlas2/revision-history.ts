import type { ManuscriptRevision, ManuscriptRevisionReason } from "./types";

export type RevisionSummary = {
  id: string;
  chapterId: string;
  version: number;
  reason: ManuscriptRevisionReason;
  createdAt: number;
  title?: string;
  characterCount: number;
};

export const REVISION_REASON_LABEL: Record<ManuscriptRevisionReason, string> = {
  manual: "직접 저장",
  "autosave-checkpoint": "자동 저장",
  analysis: "설정 찾기 시점",
  "before-ai-apply": "AI 제안 적용 전",
  "after-ai-apply": "AI 제안 적용 후",
  "conflict-recovery": "충돌 복구 전",
};

export function revisionReasonLabel(reason: ManuscriptRevisionReason | string): string {
  return REVISION_REASON_LABEL[reason as ManuscriptRevisionReason] || "저장된 버전";
}

/** Newest-first metadata for one chapter's revisions; bodies stay on the server. */
export function revisionSummaries(revisions: ManuscriptRevision[], chapterId: string): RevisionSummary[] {
  return revisions
    .filter((revision) => revision.chapterId === chapterId)
    .sort((a, b) => b.createdAt - a.createdAt || b.version - a.version)
    .map((revision) => ({
      id: revision.id,
      chapterId: revision.chapterId,
      version: revision.version,
      reason: revision.reason,
      createdAt: revision.createdAt,
      title: revision.title,
      characterCount: (revision.content || "").length,
    }));
}

/** "오늘 오후 3:12" / "어제 오전 9:02" / "9월 28일 오후 1:05" */
export function formatRevisionTime(timestamp: number, now = Date.now()): string {
  const date = new Date(timestamp);
  const time = date.toLocaleTimeString("ko-KR", { hour: "numeric", minute: "2-digit" });
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const dayMs = 24 * 60 * 60 * 1000;
  if (timestamp >= startOfToday.getTime()) return `오늘 ${time}`;
  if (timestamp >= startOfToday.getTime() - dayMs) return `어제 ${time}`;
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  const day = date.toLocaleDateString("ko-KR", sameYear ? { month: "long", day: "numeric" } : { year: "numeric", month: "long", day: "numeric" });
  return `${day} ${time}`;
}
