import type { CandidateStatus } from "./types";

export const CANDIDATE_STATUS_LABEL: Record<CandidateStatus, string> = {
  pending: "확인 대기",
  approved: "확인됨",
  rejected: "아님",
  needs_revalidation: "재확인 필요",
  retired: "폐기됨",
  superseded: "대체됨",
};

export const CANDIDATE_ACTION = {
  approve: "맞아요",
  reject: "아니에요",
  edit: "수정",
} as const;

export const PENDING_INBOX_LABEL = "새로 찾은 설정";

export const FE15 = {
  myWorks: "내 작품",
  continueWriting: "계속 쓰기",
  manageWork: "작품 관리",
  archive: "보관",
  restore: "복원",
  productIntro: "제품 소개",
  analyzeChapter: "이 회차에서 설정 찾기",
  reanalyzeChapter: "이 회차에서 설정 다시 찾기",
  addNote: "자료·설정 메모 추가",
  reviewContinuity: "설정·연속성 점검",
  submissionPack: "투고 자료 만들기",
  ruleBased: "규칙 기반 분석",
  membersSoon: "멤버 및 권한",
  activity: "활동",
  trash: "휴지통",
  sidePanel: "도우미",
} as const;

export function candidateStatusLabel(status: CandidateStatus): string {
  return CANDIDATE_STATUS_LABEL[status];
}

export function pendingCanonCount(candidates: Array<{ status: string }>): number {
  return candidates.filter((candidate) => candidate.status === "pending").length;
}

export function revalidationCanonCount(candidates: Array<{ status: string }>): number {
  return candidates.filter((candidate) => candidate.status === "needs_revalidation").length;
}

export const DEFAULT_CHAPTER_TITLE = "1화";
export const STUDIO_THEME_KEY = "atlas-studio-theme";
export const STUDIO_TIP_KEY = "atlas-studio-tip-seen";

export type StudioTheme = "light" | "dark";

export function parseStudioTheme(value: string | null | undefined): StudioTheme {
  return value === "dark" ? "dark" : "light";
}

export function applyStudioTheme(theme: StudioTheme) {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = theme;
}

export function chapterDeleteConfirmMessage(title: string) {
  return `"${title}" 회차를 삭제할까요? 분석본과 확인한 설정은 근거 보존을 위해 남습니다.`;
}

export function nextChapterIdAfterDelete(chapterIds: string[], deletedId: string): string | null {
  const index = chapterIds.indexOf(deletedId);
  if (index < 0) return chapterIds[0] ?? null;
  return chapterIds[index + 1] ?? chapterIds[index - 1] ?? null;
}

/**
 * Display-time cleanup for model or legacy text: the internal term "canon"
 * must never reach the writer. Stored text is left untouched.
 */
export function writerText(text: string | null | undefined): string {
  if (!text) return "";
  return text
    .replace(/승인(?:된)?\s*canon/gi, "확인한 설정")
    .replace(/canon\s*(?:으로|로)\s*(등록|확정)/gi, "설정집에 $1")
    .replace(/\bcanon\b(?=[가-힣])/gi, "설정")
    .replace(/\bcanon\b/gi, "설정");
}
