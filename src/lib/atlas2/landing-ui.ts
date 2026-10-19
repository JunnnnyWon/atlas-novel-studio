export const PROJECT_MANAGER_PATH = "/projects";
export const DEFAULT_FAQ_OPEN = 0;

export const WORK_CASES = [
  {
    title: "원고",
    image: "/landing/work-draft.jpg",
    body: "이미 쓴 회차를 가져와 이어서 씁니다. AI는 원문을 대신 쓰지 않고, 작가가 고른 문장만 함께 다듬습니다.",
  },
  {
    title: "설정집",
    image: "/landing/work-canon.jpg",
    body: "자료에서 나온 후보는 작가가 고르기 전까지 기준이 아닙니다. 고른 문장만 설정집에 남습니다.",
  },
  {
    title: "제출",
    image: "/landing/work-export.jpg",
    body: "고른 설정과 회차 개요로 투고용 워드와 마크다운을 만듭니다. 근거 없는 문장은 넣지 않습니다.",
  },
] as const;

export const METHOD_PARTS = [
  {
    key: "자료",
    title: "가져오는 것만 기억합니다.",
    body: "붙여넣기와 파일에서 문장 단위 근거를 남깁니다. 자료에 없는 설정은 만들지 않습니다.",
  },
  {
    key: "채택",
    title: "고른 문장만 기준이 됩니다.",
    body: "후보를 확인하고, 고치고, 고릅니다. 승인 전에는 작품의 설정이 아닙니다.",
  },
  {
    key: "점검",
    title: "그 기준으로 앞뒤를 봅니다.",
    body: "연속성, 지식 상태, 문체, 근거 없는 주장을 같은 설정집으로 보고 투고 자료로 이어갑니다.",
  },
] as const;

export const LANDING_FAQS = [
  {
    q: "AI가 원고를 대신 쓰나요?",
    a: "아닙니다. ATLAS는 문장을 대신 쓰지 않습니다. 선택한 문장에 대한 편집 의견만 주고, 적용은 작가가 합니다.",
  },
  {
    q: "아이디어만 있어도 시작할 수 있나요?",
    a: "됩니다. 내 작품에서 한 줄로 뼈대를 만들거나, 이미 가진 원고로 바로 작업실을 열 수 있습니다.",
  },
  {
    q: "설정은 언제 확정되나요?",
    a: "작가가 고른 뒤에만 설정이 됩니다. 추출된 문장은 그 전까지 후보입니다.",
  },
  {
    q: "어떤 파일을 넣을 수 있나요?",
    a: "TXT, Markdown, Word, PDF, HWPX를 넣습니다. 붙여넣기도 됩니다. 파일 하나가 회차 하나가 되니 한 화씩 나눠 올려 주세요. HWP는 한글에서 HWPX로 저장해 올리면 됩니다.",
  },
  {
    q: "모델이 없어도 쓰나요?",
    a: "됩니다. 키가 없거나 응답이 없으면 규칙 기반 분석으로 정리하고, 가짜 결과는 만들지 않습니다.",
  },
  {
    q: "투고 자료에는 무엇이 들어가나요?",
    a: "맞아요 한 설정과 작가가 고른 회차 개요만 들어갑니다. 근거 없는 문장은 빼둡니다.",
  },
] as const;

export function toggleFaq(openIndex: number, clickedIndex: number) {
  return openIndex === clickedIndex ? -1 : clickedIndex;
}

export function faqIsOpen(openIndex: number, itemIndex: number) {
  return openIndex === itemIndex;
}

export function faqAnswer(openIndex: number, itemIndex: number) {
  return faqIsOpen(openIndex, itemIndex) ? LANDING_FAQS[itemIndex]?.a ?? null : null;
}

export function projectManagerCtaHref() {
  return PROJECT_MANAGER_PATH;
}
