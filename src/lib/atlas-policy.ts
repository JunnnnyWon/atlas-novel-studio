// Policy and consent definitions shared by the consent gate, the API and the
// /privacy and /terms pages. Bump ATLAS_POLICY_VERSION whenever the policy
// text changes materially; every user is asked again for required items.

export const ATLAS_POLICY_VERSION = "2026-10-20";
export const ATLAS_POLICY_EFFECTIVE_DATE = "2026년 10월 20일";

export const CONSENT_TYPES = ["terms", "privacy", "ai_content", "research_contact", "marketing"] as const;
export type ConsentType = (typeof CONSENT_TYPES)[number];

export type ConsentDefinition = {
  type: ConsentType;
  required: boolean;
  title: string;
  summary: string;
  href?: string;
};

export const CONSENT_DEFINITIONS: ConsentDefinition[] = [
  {
    type: "terms",
    required: true,
    title: "서비스 이용약관 동의",
    summary: "ATLAS 작업실을 이용하기 위한 기본 약관입니다.",
    href: "/terms",
  },
  {
    type: "privacy",
    required: true,
    title: "개인정보 수집·이용 동의",
    summary: "계정 정보(이메일·이름), 서비스 이용 기록(화면·기능 사용, 접속 기기, 유입 경로, 작성 분량)을 서비스 운영과 개선 통계에 씁니다. 원고 내용은 통계에 쓰지 않습니다.",
    href: "/privacy",
  },
  {
    type: "ai_content",
    required: false,
    title: "AI 품질 개선을 위한 원고·요청 보관 (선택)",
    summary: "AI 기능에 보낸 원고 일부와 결과를 최대 1년 보관해 오류 분석과 품질 개선에 씁니다. 동의하지 않으면 30일 뒤 자동 삭제됩니다.",
    href: "/privacy#ai",
  },
  {
    type: "research_contact",
    required: false,
    title: "사용자 인터뷰·설문 연락 (선택)",
    summary: "제품 개선 인터뷰나 설문 요청을 이메일로 받습니다.",
  },
  {
    type: "marketing",
    required: false,
    title: "새 기능·이벤트 소식 받기 (선택)",
    summary: "업데이트와 이벤트 안내를 이메일로 받습니다.",
  },
];

export const REQUIRED_CONSENTS = CONSENT_DEFINITIONS.filter((item) => item.required).map((item) => item.type);

export function isConsentType(value: unknown): value is ConsentType {
  return typeof value === "string" && (CONSENT_TYPES as readonly string[]).includes(value);
}

/** Prompt traces are kept this long for everyone (operations, abuse and failure analysis). */
export const LLM_TRACE_BASE_RETENTION_DAYS = 30;
/** With `ai_content` consent, traces are kept up to this long for quality improvement. */
export const LLM_TRACE_CONSENTED_RETENTION_DAYS = 365;

// --- Onboarding survey ------------------------------------------------------

export type SurveyOption = { value: string; label: string };
export type SurveyQuestion = {
  id: "writer_stage" | "experience" | "weekly_hours" | "primary_goal" | "heard_from" | "genres" | "platforms" | "tools";
  title: string;
  multiple: boolean;
  options: SurveyOption[];
};

export const ONBOARDING_QUESTIONS: SurveyQuestion[] = [
  {
    id: "writer_stage",
    title: "지금 어떤 작가인가요?",
    multiple: false,
    options: [
      { value: "hobby", label: "취미로 쓴다" },
      { value: "aspiring", label: "데뷔·공모전을 준비한다" },
      { value: "serial_amateur", label: "무료 연재 중이다" },
      { value: "serial_paid", label: "유료 연재·계약 작가다" },
      { value: "pro", label: "전업 작가다" },
      { value: "editor", label: "편집자·PD·기획자다" },
      { value: "student", label: "학생·수강생이다" },
    ],
  },
  {
    id: "experience",
    title: "웹소설을 쓴 지 얼마나 됐나요?",
    multiple: false,
    options: [
      { value: "lt1", label: "1년 미만" },
      { value: "1to3", label: "1~3년" },
      { value: "3to5", label: "3~5년" },
      { value: "gt5", label: "5년 이상" },
    ],
  },
  {
    id: "weekly_hours",
    title: "일주일에 집필에 쓰는 시간은?",
    multiple: false,
    options: [
      { value: "lt5", label: "5시간 미만" },
      { value: "5to15", label: "5~15시간" },
      { value: "15to30", label: "15~30시간" },
      { value: "gt30", label: "30시간 이상" },
    ],
  },
  {
    id: "genres",
    title: "주로 쓰는 장르 (여러 개 선택)",
    multiple: true,
    options: [
      { value: "fantasy", label: "판타지" },
      { value: "modern_fantasy", label: "현대 판타지" },
      { value: "romance", label: "로맨스" },
      { value: "romance_fantasy", label: "로맨스 판타지" },
      { value: "bl", label: "BL" },
      { value: "martial", label: "무협" },
      { value: "mystery", label: "미스터리·스릴러" },
      { value: "sf", label: "SF" },
      { value: "light_novel", label: "라이트노벨" },
      { value: "literary", label: "순문학·기타" },
    ],
  },
  {
    id: "platforms",
    title: "연재하거나 목표로 하는 플랫폼 (여러 개 선택)",
    multiple: true,
    options: [
      { value: "naver_series", label: "네이버 시리즈" },
      { value: "kakao_page", label: "카카오페이지" },
      { value: "munpia", label: "문피아" },
      { value: "novelpia", label: "노벨피아" },
      { value: "joara", label: "조아라" },
      { value: "ridi", label: "리디" },
      { value: "contest", label: "공모전" },
      { value: "none", label: "아직 없음" },
    ],
  },
  {
    id: "tools",
    title: "지금 쓰는 집필 도구 (여러 개 선택)",
    multiple: true,
    options: [
      { value: "hangul", label: "한글(HWP)" },
      { value: "word", label: "워드" },
      { value: "google_docs", label: "구글 문서" },
      { value: "notion", label: "노션" },
      { value: "scrivener", label: "스크리브너" },
      { value: "chatgpt", label: "ChatGPT 등 AI" },
      { value: "other", label: "기타" },
    ],
  },
  {
    id: "primary_goal",
    title: "ATLAS로 가장 해결하고 싶은 것은?",
    multiple: false,
    options: [
      { value: "consistency", label: "설정·개연성 오류 줄이기" },
      { value: "speed", label: "더 빨리 쓰기" },
      { value: "quality", label: "문장 다듬기" },
      { value: "planning", label: "기획·플롯 정리" },
      { value: "submission", label: "공모전·투고 준비" },
      { value: "explore", label: "그냥 써 보기" },
    ],
  },
  {
    id: "heard_from",
    title: "ATLAS를 어떻게 알게 됐나요?",
    multiple: false,
    options: [
      { value: "friend", label: "지인 추천" },
      { value: "community", label: "작가 커뮤니티" },
      { value: "sns", label: "SNS" },
      { value: "search", label: "검색" },
      { value: "school", label: "학교·강의" },
      { value: "event", label: "행사·공모전" },
      { value: "other", label: "기타" },
    ],
  },
];

export function surveyOptionAllowed(questionId: string, value: string): boolean {
  const question = ONBOARDING_QUESTIONS.find((item) => item.id === questionId);
  return Boolean(question?.options.some((option) => option.value === value));
}
