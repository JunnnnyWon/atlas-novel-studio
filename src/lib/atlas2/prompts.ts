// Prompt builders + JSON schemas for each AI task. Genre-neutral throughout.
// Every prompt asks the model to ground its output in the writer's own material
// and to return strict JSON, so the response can drive real structured state.

import type { AskKind, CanonKind, ManuscriptAssistAction, Project } from "./types";
import { freshApprovedCanon, visibleChapters } from "./source-lifecycle";
import type { CanonHit, SpanHit } from "./retrieval";
import { ASK_KIND_GUIDANCE, ASK_KIND_LABEL } from "./ask-kinds";

const SYSTEM_BASE =
  "당신은 개인 웹소설 작가를 돕는 창작 보조 시스템 '아틀라스'입니다. " +
  "어떤 장르에도 중립적으로 동작해야 하며, 특정 데모 작품이나 고정된 인물/설정을 가정하지 않습니다. " +
  "작가가 준 자료와 승인된 canon만 근거로 삼고, 근거가 없으면 지어내지 않습니다. " +
  "작가에게 보이는 문장(답변·요약·진단·제안)에는 영어 'canon'을 쓰지 말고 '설정' 또는 '설정집'이라고 씁니다. " +
  "출력은 항상 지정된 JSON 스키마만, 코드펜스 없이 순수 JSON으로 반환합니다.";

const WEBNOVEL_TITLE_GUIDE =
  "제목은 웹소설 독자가 장르, 주인공의 역할, 도입부의 위기나 관계 훅을 한눈에 느끼게 해야 합니다. " +
  "단순히 '인물 이름의 직업'이나 맥락 없는 'A의 B'로 끝내지 말고, 원고에 확인되는 갈등·상황·욕망 중 하나를 제목에 결합하세요. " +
  "'[위기/세계]의 [직업/역할]', '[사건/관계]을 [행동]하시겠습니까?', '[강한 상대/상황]의 [역할]이 되었다'처럼 웹소설형 훅의 구조를 참고하되, 예시 문구를 그대로 복사하지 마세요. " +
  "원고에 없는 스포일러, 미래 사건, 새 설정은 제목에도 추가하지 않습니다.";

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
        `표현은 장르 중립적으로 유지합니다. ${WEBNOVEL_TITLE_GUIDE} 다음 JSON만 반환하세요:\n` +
        `{
  "title": "장르·역할·핵심 갈등이 드러나는 8~28자 웹소설 제목",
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
  const chapters = visibleChapters(project)
    .slice()
    .sort((a, b) => a.order - b.order)
        .map((chapter) => `[#${chapter.id} v${chapter.version} ${chapter.title}]\n${chapter.summary?.text || (chapter.content || "").slice(0, 12_000)}`)
    .join("\n\n");
  return [
    { role: "system" as const, content: SYSTEM_BASE },
    {
      role: "user" as const,
      content:
        `다음은 작가가 직접 쓴 원고입니다.\n\n${chapters}\n\n` +
        "원고에 실제로 드러난 사실만 사용해 작품 개요 초안을 제안하세요. 미래 전개나 자료에 없는 설정은 창작하지 마세요. " +
        `${WEBNOVEL_TITLE_GUIDE} 제목 후보는 서로 같은 어구만 바꾼 변형이 아니라, 직업·관계·위기·선택을 각각 다른 각도에서 잡은 4개여야 합니다. ` +
        "title에는 네 후보 중 가장 강한 하나를 넣고 titleCandidates에도 같은 제목을 포함하세요. " +
        "episodeSeeds는 제공된 각 회차를 한 항목씩 요약하고 원고에 없는 다음 회차를 만들지 않습니다. 다음 JSON만 반환하세요:\n" +
        `{
  "title": "가장 적합한 웹소설 제목",
  "titleCandidates": ["서로 다른 훅의 웹소설 제목 후보 4개"],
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
        "\n\n자료를 한 번은 인물·관계 중심으로, 한 번은 세계·장소·규칙·사건 중심으로 훑은 뒤 중요한 canon 후보를 뽑아 주세요. " +
        "관계만 추출하고 멈추지 마세요. 문장에 근거가 있다면 다음 항목을 고르게 확인합니다: " +
        "주요 인물의 이름·직업·신분·소속·능력·목표·결핍, 인물 사이의 명시적 관계, " +
        "이름이 있는 장소·국가·조직·가문·직업 체계·마법/능력 규칙·제약·반복해서 중요한 물건, " +
        "줄거리를 바꾸는 사건, 회수 가능한 복선, 누가 무엇을 알고 모르는지에 대한 지식 상태. " +
        "시나리오 형식이라도 행동과 대사가 직접 뒷받침하는 최소 사실은 추출할 수 있습니다. 다만 단역, 배경 동작, 한 번 스치는 소품, 평범한 이동은 제외하세요. " +
        "인물/설정/사건/관계/복선/지식상태를 구분하고, 반드시 위 문장에서 실제로 확인되는 내용만 추출합니다. " +
        "title은 짧은 식별자여야 합니다. 인물·장소·조직·물건은 고유명사를, 관계는 '인물A ↔ 인물B', 사건은 널리 다시 찾을 수 있는 사건명을 사용하세요. " +
        "인물, 설정, 사건, 관계, 복선, 지식 상태, 인물 설정처럼 종류만 반복하는 제목은 금지합니다. " +
        "statement는 근거 문장을 과장하지 않는 한 문장 canon 서술입니다. " +
        "각 후보에는 근거가 된 span id를 evidence에 넣으세요(자료에 없는 내용 금지).\n" +
        "다음 JSON만 반환하세요:\n" +
        `{
  "candidates": [{
    "kind": "character|setting|event|relationship|foreshadowing|knowledge",
    "title": "짧은 식별자(인물·장소·조직·사건·관계)",
    "statement": "근거에 충실한 한 문장 canon 서술",
    "detail": "선택: 부연",
    "tags": ["태그"],
    "confidence": 0.0,
    "evidence": ["근거 span id"]
  }]
}\n` +
        "최대 25개. 중요도와 재사용 가능성을 우선하고, 확신이 낮으면 confidence를 낮게. 근거 span이 없는 후보는 만들지 마세요.",
    },
  ];
}

// --- Context Q&A -------------------------------------------------------------

export type AskThreadTurn = { question: string; conclusion: string };

export type AskPromptOptions = {
  kind?: AskKind;
  /** Earlier turns in the same thread, oldest first (conversation context, not evidence). */
  thread?: AskThreadTurn[];
  /** Passage the writer selected in the editor. */
  selection?: { chapterTitle: string; text: string };
  /** Human label for the chapter range the answer may use, e.g. "3화까지". */
  scopeLabel?: string;
};

export function contextMessages(
  question: string,
  canonHits: CanonHit[],
  spanHits: SpanHit[],
  overview = "",
  options: AskPromptOptions = {},
) {
  const canonBlock =
    canonHits.map((h) => `- [canon:${h.canon.id}] (${h.canon.kind}) ${h.canon.statement}`).join("\n") ||
    "(관련 승인 설정 없음)";
  const spanBlock =
    spanHits.map((h) => `- [${h.span.id}] (${h.sourceLabel}) ${h.span.text}`).join("\n") || "(관련 자료 근거 없음)";
  const overviewBlock = overview.trim() || "(저장된 개요 없음)";
  const kind = options.kind ?? "fact";
  const threadBlock = options.thread?.length
    ? "[이전 대화 — 맥락 참고용, 근거 아님]\n"
      + options.thread.map((turn, index) => `${index + 1}. 질문: ${turn.question}\n   답: ${turn.conclusion}`).join("\n")
      + "\n'그 사람', '그 이유', '거기서' 같은 표현은 이전 대화를 기준으로 해석하세요. 다만 답의 근거는 아래 근거 목록에서만 가져옵니다.\n\n"
    : "";
  const selectionBlock = options.selection
    ? `[작가가 고른 문단 — ${options.selection.chapterTitle}]\n"""\n${options.selection.text}\n"""\n이 문단에 대한 질문입니다. 고른 문단 자체는 확인 대상이며 그 자체로 근거가 되지 않습니다.\n\n`
    : "";
  return [
    { role: "system" as const, content: SYSTEM_BASE },
    {
      role: "user" as const,
      content:
        threadBlock +
        selectionBlock +
        `작가 질문 (${ASK_KIND_LABEL[kind]}${options.scopeLabel ? ` · ${options.scopeLabel}` : ""}): "${question}"\n\n` +
        `아래는 이 작품의 근거입니다.\n[작품 개요]\n${overviewBlock}\n\n[승인 설정]\n${canonBlock}\n\n[자료 근거]\n${spanBlock}\n\n` +
        "저장된 개요와 원고는 작가가 준 자료입니다. 승인 설정이 비어 있어도 개요·원고에 있는 내용으로 답하세요. " +
        "인물 질문이거나 관계 질문이면 회차 시점의 knowledge·relationship 설정을 다른 설정보다 먼저 쓰세요. " +
        "근거에 없는 사실은 단정하지 말고 gaps에 '원고에 없는 것'으로 적으세요. 새 설정을 지어내지 마세요.\n" +
        `답변 형식: ${ASK_KIND_GUIDANCE[kind]}\n` +
        "verdict는 근거로 전부 확인되면 confirmed, 일부만 확인되면 partial, 근거가 없으면 unknown. " +
        "모든 items에는 그 내용을 뒷받침하는 근거 id를 citationIds에 넣고, 근거가 없는 항목은 items에 넣지 말고 gaps로 보내세요. " +
        "개요를 근거로 썼으면 id는 overview 입니다. 마크다운 기호(**, #, -)는 쓰지 마세요. " +
        "followUps에는 작가가 이어서 물어볼 만한 짧은 질문을 2~3개. 다음 JSON만 반환하세요:\n" +
        `{
  "verdict": "confirmed|partial|unknown",
  "conclusion": "한두 문장 결론",
  "items": [{"label": "선택: 인물·회차·분류", "text": "근거로 확인된 내용 한 문장", "citationIds": ["근거 id"]}],
  "gaps": ["원고·설정에서 확인되지 않는 것"],
  "followUps": ["이어서 물어볼 질문"]
}`,
    },
  ];
}

// --- Draft review ------------------------------------------------------------

export function reviewMessages(project: Project, draftLabel: string, draft: string, throughChapterOrder?: number) {
  const canon = freshApprovedCanon(project, throughChapterOrder);
  const canonBlock =
    canon.map((c) => `- [canon:${c.id}] (${c.kind}) ${c.statement}`).join("\n") ||
    "(승인된 canon이 아직 없음 — 명백한 자체 모순 위주로 검수)";
  return [
    { role: "system" as const, content: SYSTEM_BASE },
    {
      role: "user" as const,
      content:
        `승인된 canon:\n${canonBlock}\n\n` +
        `검수할 초안 "${draftLabel}":\n"""\n${draft}\n"""\n\n` +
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
  "polish-sentence": "문장을 자연스럽게 다듬기",
  "polish-dialogue": "대사를 인물 말투에 맞게 다듬기",
  dialogue: "대사를 캐릭터답고 자연스럽게 다듬기",
  "raise-immersion": "장면의 몰입감을 높이되 사건을 바꾸지 않기",
  immersion: "장면의 몰입감과 다음 문장으로 넘어가는 힘을 살리기",
  "mobile-breath": "모바일 호흡에 맞게 문장 길이를 정리하기",
  "webnovel-flow": "모바일 웹소설 호흡과 문단을 정리하기",
  clarify: "의미를 더 명확하게 만들기",
  "preserve-tone": "현재 문체와 리듬을 유지하며 다듬기",
  diagnose: "중복과 어색한 표현을 진단하기",
  "canon-check": "승인 설정과 충돌하는지 확인하기",
  "canon-conflict": "승인 설정과 충돌하는지 확인하기",
  "pov-diagnose": "시점과 화자가 흔들린 곳을 진단하기",
  "redundancy-diagnose": "중복과 어색한 표현을 진단하기",
};

const ASSIST_RULE: Record<ManuscriptAssistAction, string> = {
  polish:
    "어색하거나 지나치게 긴 문장, 같은 의미의 반복, 늘어지는 설명을 정리하세요. 문장을 과하게 문학적으로 꾸미지 말고 웹소설로 자연스럽게 읽히게 하세요.",
  "polish-sentence":
    "어색하거나 지나치게 긴 문장, 같은 의미의 반복, 늘어지는 설명을 정리하세요. 문장을 과하게 문학적으로 꾸미지 말고 웹소설로 자연스럽게 읽히게 하세요.",
  dialogue:
    "선택 영역의 대사와 바로 붙은 지문만 다룹니다. 캐릭터의 기존 말투와 성격을 유지하고, 설명조 대사와 지문-대사 간 정보 반복을 줄이며, 감정이 강한 장면을 지나치게 정제하지 마세요.",
  "polish-dialogue":
    "선택 영역의 대사와 바로 붙은 지문만 다룹니다. 캐릭터의 기존 말투와 성격을 유지하고, 설명조 대사와 지문-대사 간 정보 반복을 줄이며, 감정이 강한 장면을 지나치게 정제하지 마세요.",
  immersion:
    "사건을 바꾸지 않는 범위에서 긴장감, 감정 흐름, 행동의 인과, 정보 공개 타이밍, 장면 속도와 다음 장면으로 넘어가는 힘을 높이세요. 선택 영역 안에서는 문장 순서나 문단 배치를 조정할 수 있습니다.",
  "raise-immersion":
    "사건을 바꾸지 않는 범위에서 긴장감, 감정 흐름, 행동의 인과, 정보 공개 타이밍, 장면 속도와 다음 장면으로 넘어가는 힘을 높이세요. 선택 영역 안에서는 문장 순서나 문단 배치를 조정할 수 있습니다.",
  "webnovel-flow":
    "모바일 화면에서 읽는 흐름을 기준으로 긴 문단을 나누고, 중요한 대사와 행동이 묻히지 않게 하며, 한 문단에 몰린 정보와 불필요한 수식어를 줄이세요.",
  "mobile-breath":
    "모바일 화면에서 읽는 흐름을 기준으로 긴 문단을 나누고, 중요한 대사와 행동이 묻히지 않게 하며, 한 문단에 몰린 정보와 불필요한 수식어를 줄이세요.",
  clarify:
    "모호한 주어, 인과, 시간 순서와 장면 정보를 원문에 있는 범위에서 명확하게 하세요.",
  "preserve-tone":
    "작가 고유의 어휘, 문장 길이, 서술 시점, 대사 호흡을 최대한 보존하고 꼭 필요한 부분만 최소한으로 손보세요.",
  diagnose:
    "대안을 억지로 만들지 말고 중복, 어색한 표현, 시점 흔들림, 과도하거나 부족한 설명을 짧고 구체적으로 진단하세요.",
  "canon-check":
    "선택 문장이 승인 설정의 사건, 관계, 지식 상태와 충돌하는지만 확인하세요. 충돌이 없으면 없다고 명확히 답하세요.",
  "canon-conflict":
    "선택 문장이 승인 설정의 사건, 관계, 지식 상태와 충돌하는지만 확인하세요. 충돌이 없으면 없다고 명확히 답하세요.",
  "pov-diagnose":
    "시점과 화자가 흔들린 곳만 짧고 구체적으로 진단하세요. 대안을 억지로 만들지 마세요.",
  "redundancy-diagnose":
    "중복과 어색한 표현만 짧고 구체적으로 진단하세요. 대안을 억지로 만들지 마세요.",
};

function characterVoiceBlock(project: Project): string {
  const lines = project.characters
    .filter((character) => character.voiceSamples?.some((sample) => sample.trim()))
    .map((character) => `- ${character.name}: ${character.voiceSamples!.filter((sample) => sample.trim()).slice(0, 4).join(" / ")}`);
  if (!lines.length) return "";
  return `[인물 대표 대사]\n${lines.join("\n")}\n대사는 위 말투를 따르고, 대표 대사와 어긋나는 말투로 바꾸지 마세요.\n\n`;
}

export function manuscriptAssistMessages(input: {
  project: Project;
  action: ManuscriptAssistAction;
  selectedText: string;
  before: string;
  after: string;
}) {
  const canon = freshApprovedCanon(input.project);
  const canonBlock = canon.map((c) => `- [${c.id}] ${c.statement}`).join("\n") || "(승인 설정 없음)";
  const alternativesRule =
    input.action === "diagnose" || input.action === "canon-check"
      || input.action === "canon-conflict" || input.action === "pov-diagnose" || input.action === "redundancy-diagnose"
      ? "대안이 실제로 도움이 될 때만 alternatives에 넣고, 필요 없으면 빈 배열로 두세요."
      : "작가가 고를 수 있도록 의미를 바꾸지 않는 대안 2~3개를 alternatives에 넣으세요. 문단 작업은 문자열 안의 줄바꿈으로 표현할 수 있습니다.";
  return [
    {
      role: "system" as const,
      content:
        SYSTEM_BASE +
        " 당신은 대필자가 아니라 웹소설 전문 편집자입니다. 선택되지 않은 문장을 다시 쓰거나 다음 내용을 창작하지 마세요. " +
        "원작의 세계관, 설정, 사건, 인물 관계, 캐릭터 성격과 말투, 작가의 분위기를 보존하고 원문에 없는 복선·떡밥·정보를 추가하지 마세요. " +
        " 고유명사·시점·말투·의미를 바꾸지 마세요. 문체 유지는 기본 가드레일입니다. 따로 문체를 바꾸라는 요청이 없으면 현재 문체와 리듬을 유지하세요. " +
        "작품에 작가 문체 가이드가 있으면 모든 편집에 공통으로 적용하세요. " +
        "대안이 원문을 지키지 못하면 빈 alternatives를 반환하세요.",
    },
    {
      role: "user" as const,
      content:
        `작업: ${ASSIST_LABEL[input.action]}\n작업 기준: ${ASSIST_RULE[input.action]}\n\n` +
        (input.project.styleGuide?.length
          ? `[작가 문체 가이드]\n${input.project.styleGuide.map((rule) => `- ${rule}`).join("\n")}\n\n`
          : "") +
        (input.action === "polish-dialogue" || input.action === "dialogue"
          ? characterVoiceBlock(input.project)
          : "") +
        `[앞 문맥]\n${input.before}\n\n[선택 문장]\n${input.selectedText}\n\n[뒤 문맥]\n${input.after}\n\n` +
        `[승인 설정]\n${canonBlock}\n\n` +
        `${alternativesRule} 원문의 의미, 고유명사, 사건, 관계, 시점과 말투를 임의로 바꾸지 마세요. ` +
        "재미·몰입감·가독성·장면 전달력을 우선하되 필요 이상의 감성적·문학적 표현은 추가하지 마세요. " +
        "canonEvidence에는 판단에 실제 사용한 승인 설정 id만 넣으세요. 다음 JSON만 반환하세요:\n" +
        `{"diagnosis":"짧고 구체적인 편집 의견","alternatives":["대안"],"canonEvidence":["canon id"]}`,
    },
  ];
}
