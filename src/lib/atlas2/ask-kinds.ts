// Question types for 물어보기. Pure (client-safe): the composer shows them,
// the prompt uses the guidance, and analytics records the kind.

import type { AskKind, AskVerdict } from "./types";

export const ASK_KINDS: Array<{ kind: AskKind; label: string; hint: string; example: string }> = [
  { kind: "fact", label: "사실 확인", hint: "예/아니오로 답할 수 있는 설정 확인", example: "아르노는 세리아가 회귀한 걸 알고 있어?" },
  { kind: "character", label: "인물 정리", hint: "한 인물의 정체·성격·관계·목표", example: "마리엔은 어떤 인물이야?" },
  { kind: "knowledge", label: "누가 무엇을 아는가", hint: "지금 회차까지 각 인물이 아는 것과 모르는 것", example: "비밀 계약 사실을 누가 알고 있어?" },
  { kind: "timeline", label: "사건 순서", hint: "회차 순서대로 일어난 일", example: "1화부터 지금까지 주요 사건 순서는?" },
  { kind: "foreshadow", label: "떡밥·복선 추적", hint: "깔아 둔 복선과 회수 여부", example: "아직 회수되지 않은 복선이 있어?" },
  { kind: "scene", label: "이 장면 확인", hint: "고른 문단이 앞 설정·원고와 맞는지", example: "이 장면이 앞 회차 설정과 어긋나지 않아?" },
];

export const ASK_KIND_LABEL: Record<AskKind, string> = Object.fromEntries(
  ASK_KINDS.map((item) => [item.kind, item.label]),
) as Record<AskKind, string>;

export const ASK_VERDICT_LABEL: Record<AskVerdict, string> = {
  confirmed: "확실",
  partial: "일부만 확인됨",
  unknown: "원고에 없음",
};

export function isAskKind(value: unknown): value is AskKind {
  return typeof value === "string" && ASK_KINDS.some((item) => item.kind === value);
}

export function isAskVerdict(value: unknown): value is AskVerdict {
  return value === "confirmed" || value === "partial" || value === "unknown";
}

/** Light keyword guess when the writer did not pick a type. */
export function inferAskKind(question: string, hasSelection = false): AskKind {
  if (hasSelection) return "scene";
  const q = question.replace(/\s+/g, "");
  if (/복선|떡밥|회수|암시|伏線/.test(q)) return "foreshadow";
  if (/순서|타임라인|연표|언제|흐름|시간순|전개/.test(q)) return "timeline";
  if (/누가알|알고있|알아\?|아는지|모르|눈치|비밀을|정체를/.test(q)) return "knowledge";
  if (/어떤인물|누구야|누구인|성격|인물정리|캐릭터|관계/.test(q)) return "character";
  if (/장면|이부분|이문단|어긋|모순|충돌/.test(q)) return "scene";
  return "fact";
}

/** Per-type instructions for the structured answer. */
export const ASK_KIND_GUIDANCE: Record<AskKind, string> = {
  fact: "예/아니오로 답할 수 있는 질문이면 conclusion을 '예' 또는 '아니오'로 시작하고, 그렇지 않으면 핵심을 한두 문장으로 답하세요. items에는 판단 근거가 된 사실을 1~4개.",
  character: "conclusion은 인물을 한 문장으로 정의. items는 label을 '정체'·'성격'·'관계'·'목표'·'비밀' 중 해당하는 것으로 붙여 2~6개.",
  knowledge: "질문 범위 회차까지만 봅니다. items는 label에 인물 이름을 넣고, text는 '안다: …' 또는 '모른다: …' 또는 '눈치챘다: …'로 시작. 원고에서 확인되지 않으면 gaps로.",
  timeline: "items를 회차 순서대로. label에 회차(예: '1화'), text에 그 회차에서 일어난 일 한 문장.",
  foreshadow: "items는 label에 '회수됨' 또는 '미회수'를 넣고, text에 복선 내용과 깔린 회차·회수된 회차를 적으세요. 추측으로 회수 여부를 단정하지 마세요.",
  scene: "작가가 고른 문단을 앞 회차 원고·설정과 대조합니다. conclusion은 '어긋나지 않습니다' 또는 '어긋나는 곳이 있습니다'로 시작. items는 맞는 점·어긋나는 점을 label('맞음'·'어긋남'·'확인 필요')과 함께.",
};
