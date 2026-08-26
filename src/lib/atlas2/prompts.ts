// Prompt builders + JSON schemas for each AI task. Genre-neutral throughout.
// Every prompt asks the model to ground its output in the writer's own material
// and to return strict JSON, so the response can drive real structured state.

import type { CanonKind, ManuscriptAssistAction, Project } from "./types";
import { approvedCanon } from "./types";
import type { CanonHit, SpanHit } from "./retrieval";

const SYSTEM_BASE =
  "당신은 개인 웹소설 작가를 돕는 창작 보조 시스템 '아틀라스'입니다. " +
  "어떤 장르에도 중립적으로 동작해야 하며, 특정 데모 작품이나 고정된 인물/설정을 가정하지 않습니다. " +
  "작가가 준 자료와 승인된 canon만 근거로 삼고, 근거가 없으면 지어내지 않습니다. " +
  "출력은 항상 지정된 JSON 스키마만, 코드펜스 없이 순수 JSON으로 반환합니다.";

export const CANON_KINDS: CanonKind[] = [
  "character",
  "setting",
  "event",
  "relationship",
  "foreshadowing",
  "knowledge",
];

// --- Project genesis ---------------------------------------------------------

export function genesisMessages(topic: string) {
  return [
    { role: "system" as const, content: SYSTEM_BASE },
    {
      role: "user" as const,
      content:
        `작가가 새 작품 주제를 한 줄로 입력했습니다: "${topic}"\n\n` +
        "이 주제에서 출발하는 초기 기획 뼈대를 만들어 주세요. 주제의 장르는 자유롭게 추론하되 " +
        "표현은 장르 중립적으로 유지합니다. 다음 JSON만 반환하세요:\n" +
        `{
  "title": "8~20자 제목",
  "genre": "추론한 장르 라벨(자유 문자열)",
  "logline": "한 문장 로그라인",
  "premise": "2~3문장 전제",
  "toneTags": ["톤/키워드", "3~5개"],
  "characters": [{"name":"이름 또는 역할","role":"역할","note":"한 줄 소개"}],
  "episodeSeeds": [{"no":1,"title":"회차 제목","beat":"핵심 전개"}]
}\n` +
        "characters는 2~4명, episodeSeeds는 3개. 실제 인명이 떠오르면 써도 되지만, 주제와 무관한 고정 이름을 쓰지 마세요.",
    },
  ];
}

export function manuscriptOverviewMessages(project: Project) {
  const chapters = project.manuscripts
    .slice()
    .sort((a, b) => a.order - b.order)
    .map((chapter) => `[#${chapter.id} v${chapter.version} ${chapter.title}]\n${chapter.content.slice(0, 12_000)}`)
    .join("\n\n");
  return [
    { role: "system" as const, content: SYSTEM_BASE },
    {
      role: "user" as const,
      content:
        `다음은 작가가 직접 쓴 원고입니다.\n\n${chapters}\n\n` +
        "원고에 실제로 드러난 사실만 사용해 작품 개요 초안을 제안하세요. 미래 전개나 자료에 없는 설정은 창작하지 마세요. " +
        "episodeSeeds는 제공된 각 회차를 한 항목씩 요약하고 원고에 없는 다음 회차를 만들지 않습니다. 다음 JSON만 반환하세요:\n" +
        `{
  "title": "작품 제목 제안",
  "genre": "근거가 있는 장르 라벨",
  "logline": "원고에 근거한 한 문장 소개",
  "premise": "원고에서 확인되는 작품 전제 2~3문장",
  "toneTags": ["3~5개"],
  "characters": [{"name":"이름","role":"원고에서 확인되는 역할","note":"근거가 있는 한 줄 설명"}],
  "episodeSeeds": [{"no":1,"title":"현재 회차 제목","beat":"현재 회차에서 실제로 벌어진 내용"}]
}`,
    },
  ];
}

// --- Canon extraction --------------------------------------------------------

export function extractMessages(sourceLabel: string, spans: { id: string; text: string }[]) {
  const numbered = spans.map((s) => `[${s.id}] ${s.text}`).join("\n");
  return [
    { role: "system" as const, content: SYSTEM_BASE },
    {
      role: "user" as const,
      content:
        `다음은 작가 자료 "${sourceLabel}"의 문장들입니다. 각 문장 앞 대괄호는 근거 좌표(span id)입니다.\n\n` +
        numbered +
        "\n\n이 자료에서 작품 설정으로 확정할 만한 canon 후보를 뽑아 주세요. " +
        "인물/설정/사건/관계/복선/지식상태를 구분하고, 반드시 위 문장에서 실제로 확인되는 내용만 추출합니다. " +
        "title은 고유명사(인물 이름, 장소 이름, 사건 이름)여야 합니다. " +
        "인물, 설정, 사건, 관계, 복선, 지식 상태, 인물 설정처럼 종류만 반복하는 제목은 금지합니다. " +
        "statement는 한 문장 canon 서술입니다. " +
        "각 후보에는 근거가 된 span id를 evidence에 넣으세요(자료에 없는 내용 금지).\n" +
        "다음 JSON만 반환하세요:\n" +
        `{
  "candidates": [{
    "kind": "character|setting|event|relationship|foreshadowing|knowledge",
    "title": "고유명사(인물·장소·사건 이름)",
    "statement": "한 문장 canon 서술",
    "detail": "선택: 부연",
    "tags": ["태그"],
    "confidence": 0.0,
    "evidence": ["근거 span id"]
  }]
}\n` +
        "최대 25개. 확신이 낮으면 confidence를 낮게. 근거 span이 없는 후보는 만들지 마세요.",
    },
  ];
}

// --- Context Q&A -------------------------------------------------------------

export function contextMessages(
  question: string,
  canonHits: CanonHit[],
  spanHits: SpanHit[],
  overview = ""
) {
  const canonBlock =
    canonHits.map((h) => `- [canon:${h.canon.id}] (${h.canon.kind}) ${h.canon.statement}`).join("\n") ||
    "(관련 승인 설정 없음)";
  const spanBlock =
    spanHits.map((h) => `- [${h.span.id}] ${h.span.text}`).join("\n") || "(관련 자료 근거 없음)";
  const overviewBlock = overview.trim() || "(저장된 개요 없음)";
  return [
    { role: "system" as const, content: SYSTEM_BASE },
    {
      role: "user" as const,
      content:
        `작가 질문: "${question}"\n\n` +
        `아래는 이 작품의 근거입니다.\n[작품 개요]\n${overviewBlock}\n\n[승인 설정]\n${canonBlock}\n\n[자료 근거]\n${spanBlock}\n\n` +
        "저장된 개요와 원고는 작가가 준 자료입니다. 승인 설정이 비어 있어도 개요·원고에 있는 내용으로 답하세요. " +
        "근거에 없는 사실은 단정하지 말고, 불확실하면 uncertainty에 적으세요. " +
        "답변에 사용한 근거의 id를 citations에 넣습니다. 개요를 썼으면 id는 overview 입니다. 다음 JSON만 반환하세요:\n" +
        `{
  "answer": "근거 기반 답변",
  "citations": [{"kind":"canon|source","id":"근거 id","text":"인용한 근거 요지"}],
  "uncertainty": "선택: 불확실/누락된 부분"
}`,
    },
  ];
}

// --- Draft review ------------------------------------------------------------

export function reviewMessages(project: Project, draftLabel: string, draft: string) {
  const canon = approvedCanon(project);
  const canonBlock =
    canon.map((c) => `- [canon:${c.id}] (${c.kind}) ${c.statement}`).join("\n") ||
    "(승인된 canon이 아직 없음 — 명백한 자체 모순 위주로 검수)";
  return [
    { role: "system" as const, content: SYSTEM_BASE },
    {
      role: "user" as const,
      content:
        `승인된 canon:\n${canonBlock}\n\n` +
        `검수할 초안 "${draftLabel}":\n"""\n${draft.slice(0, 8000)}\n"""\n\n` +
        "이 초안을 canon과 대조해 검수하세요. 점검은 맞춤법·띄어쓰기·오탈자·비문 교정기가 아닙니다. " +
        "붙여 쓴 한글, 조사 호응, 가독성 교정은 내지 마세요. 가져오기 잔여처럼 보여도 작가가 보는 원고 그대로입니다. " +
        "특히 다음만 봅니다: " +
        "연속성(continuity), 인물 지식 상태(knowledge) — 인물이 '모른다'가 canon이면 초안에서 그대로 모르는 것은 정상이고 " +
        "반대로 알고 있는 것으로 나오면 충돌입니다(부정문과 긍정문을 구분하세요), " +
        "문체·말투(style)는 인물 말투나 서술 시점이 회차 안에서 갑자기 바뀌는 경우만, " +
        "근거 없는 주장(unsupported), 관계선(relationship). " +
        "정상적인 문장을 억지로 문제 삼지 마세요. 다음 JSON만 반환하세요:\n" +
        `{
  "summary": "한 줄 요약",
  "issues": [{
    "severity": "critical|warning|info",
    "category": "continuity|knowledge|style|unsupported|relationship",
    "title": "짧은 제목",
    "detail": "무엇이 왜 문제인지",
    "excerpt": "문제 문장(초안에서 인용)",
    "evidence": ["관련 canon id"],
    "suggestion": "선택: 수정 방향"
  }]
}`,
    },
  ];
}

// --- Selection-based manuscript assistance ---------------------------------

const ASSIST_LABEL: Record<ManuscriptAssistAction, string> = {
  polish: "문장을 자연스럽게 다듬기",
  clarify: "의미를 더 명확하게 만들기",
  "preserve-tone": "현재 문체와 리듬을 유지하며 다듬기",
  diagnose: "중복과 어색한 표현을 진단하기",
  "canon-check": "승인 설정과 충돌하는지 확인하기",
};

export function manuscriptAssistMessages(input: {
  project: Project;
  action: ManuscriptAssistAction;
  selectedText: string;
  before: string;
  after: string;
}) {
  const canon = approvedCanon(input.project);
  const canonBlock = canon.map((c) => `- [${c.id}] ${c.statement}`).join("\n") || "(승인 설정 없음)";
  const alternativesRule =
    input.action === "diagnose" || input.action === "canon-check"
      ? "대안이 실제로 도움이 될 때만 alternatives에 넣고, 필요 없으면 빈 배열로 두세요."
      : "작가가 고를 수 있도록 의미를 바꾸지 않는 대안 2~3개를 alternatives에 넣으세요.";
  return [
    {
      role: "system" as const,
      content:
        SYSTEM_BASE +
        " 당신은 대필자가 아니라 작가의 문장을 존중하는 편집자입니다. 선택되지 않은 문장을 다시 쓰거나 다음 내용을 창작하지 마세요.",
    },
    {
      role: "user" as const,
      content:
        `작업: ${ASSIST_LABEL[input.action]}\n\n` +
        `[앞 문맥]\n${input.before}\n\n[선택 문장]\n${input.selectedText}\n\n[뒤 문맥]\n${input.after}\n\n` +
        `[승인 설정]\n${canonBlock}\n\n` +
        `${alternativesRule} 원문의 의미, 고유명사, 시점과 말투를 임의로 바꾸지 마세요. ` +
        "canonEvidence에는 판단에 실제 사용한 승인 설정 id만 넣으세요. 다음 JSON만 반환하세요:\n" +
        `{"diagnosis":"짧고 구체적인 편집 의견","alternatives":["대안"],"canonEvidence":["canon id"]}`,
    },
  ];
}
