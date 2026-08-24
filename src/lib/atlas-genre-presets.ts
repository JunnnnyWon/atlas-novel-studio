export type GenrePresetId =
  | "romance"
  | "romantasy"
  | "fantasy"
  | "modern-fantasy"
  | "martial-arts"
  | "mystery"
  | "bl"
  | "women-oriented"
  | "game-fantasy";

export type GenrePlanningRubricItem = {
  criterion: string;
  strongSignal: string;
  riskSignal: string;
  revisionPrompt: string;
  keywords: string[];
};

export type GenrePreset = {
  id: GenrePresetId;
  label: string;
  defaultTags: string[];
  planningFocus: string[];
  planningRubric: GenrePlanningRubricItem[];
  readerExpectations: string[];
  avoidTurns: string[];
  foreshadowing: {
    density: "low" | "medium" | "high";
    maxSetupToPayoffEpisodes: number;
    recommendedCallbackEveryEpisodes: number;
  };
  keywords: string[];
};

function rubric(
  criterion: string,
  strongSignal: string,
  riskSignal: string,
  revisionPrompt: string,
  keywords: string[]
): GenrePlanningRubricItem {
  return { criterion, strongSignal, riskSignal, revisionPrompt, keywords };
}

export const GENRE_PRESETS: GenrePreset[] = [
  {
    id: "romance",
    label: "로맨스",
    defaultTags: ["로맨스", "관계", "감정선", "오해", "재회"],
    planningFocus: ["관계 진전", "감정선 설득력", "고백/오해/화해 타이밍"],
    planningRubric: [
      rubric("관계 변화의 인과", "오해, 선택, 상처, 화해가 장면 근거로 이어짐", "감정이 사건 뒤에 붙는 설명으로만 처리됨", "관계가 바뀌는 결정 장면과 대사 근거를 회차 계획에 추가하세요.", ["관계", "오해", "화해", "선택"]),
      rubric("감정 보상 타이밍", "긴장 누적 뒤 고백/접촉/인정 보상이 배치됨", "초반에 보상이 소진되거나 보상 없이 갈등만 반복됨", "3~5화 단위로 감정 보상과 새 갈등을 교차 배치하세요.", ["고백", "감정", "보상", "재회"]),
      rubric("상대 캐릭터 매력", "상대의 욕망, 결핍, 행동 방식이 독립적으로 보임", "상대가 주인공 반응 장치로만 소비됨", "상대 캐릭터의 목표와 선택 비용을 인물표에 보강하세요.", ["매력", "욕망", "결핍", "선택"]),
      rubric("관계 갈등의 지속력", "갈등이 가치관/비밀/상황 압박과 연결됨", "작은 오해 하나로 장기 갈등을 끌고 감", "갈등 원인을 개인 감정, 외부 사건, 비밀 축으로 분리하세요.", ["갈등", "비밀", "압박", "가치관"])
    ],
    readerExpectations: ["감정 보상", "관계 긴장", "캐릭터 케미"],
    avoidTurns: ["갈등 없이 빠른 화해", "상대의 감정 변화 근거 생략"],
    foreshadowing: { density: "medium", maxSetupToPayoffEpisodes: 6, recommendedCallbackEveryEpisodes: 3 },
    keywords: ["로맨스", "연애", "사랑", "재회", "계약 결혼", "고백"]
  },
  {
    id: "romantasy",
    label: "로맨스판타지",
    defaultTags: ["로맨스판타지", "궁정", "회귀", "가문", "관계"],
    planningFocus: ["권력 관계", "가문/궁정 규칙", "로맨스와 생존 목표의 결합"],
    planningRubric: [
      rubric("권력 관계와 감정선 결합", "관계 선택이 정치/가문 리스크와 함께 움직임", "로맨스와 궁정 사건이 따로 전개됨", "감정 선택이 권력 구도에 남기는 결과를 회차별로 적으세요.", ["권력", "가문", "궁정", "관계"]),
      rubric("회귀/빙의 정보의 비용", "미래 정보 사용에 대가와 한계가 있음", "미래 정보가 만능 해결책처럼 쓰임", "정보 사용 실패 사례와 오판 가능성을 추가하세요.", ["회귀", "빙의", "미래", "대가"]),
      rubric("세계관 예법과 금기", "계급, 계약, 예법이 사건 해결 방식에 영향을 줌", "궁정 배경이 장식으로만 남음", "가문/궁정 규칙이 장면 선택을 제한하는 순간을 설계하세요.", ["예법", "계약", "계급", "금기"]),
      rubric("초반 후킹과 생존 목표", "1화에서 관계 hook과 생존 목표가 동시에 제시됨", "설정 설명이 후킹보다 먼저 나옴", "첫 회차 목표를 위협, 선택, 보상 한 문장으로 압축하세요.", ["1화", "생존", "후킹", "목표"])
    ],
    readerExpectations: ["세계관적 보상", "관계와 권력의 동시 상승", "초반 후킹"],
    avoidTurns: ["설정 설명 과다", "정치 갈등과 감정선의 분리"],
    foreshadowing: { density: "medium", maxSetupToPayoffEpisodes: 7, recommendedCallbackEveryEpisodes: 3 },
    keywords: ["로판", "로맨스판타지", "공작", "황제", "왕녀", "가문", "궁정"]
  },
  {
    id: "fantasy",
    label: "판타지",
    defaultTags: ["판타지", "세계관", "마법", "모험", "성장"],
    planningFocus: ["세계관 규칙", "능력 성장", "탐험 목표", "동료 관계"],
    planningRubric: [
      rubric("세계관 규칙의 비용", "마법/금기/계약이 해결과 손실을 동시에 만듦", "규칙이 편의적 해결에만 쓰임", "핵심 능력마다 사용 조건, 대가, 실패 사례를 붙이세요.", ["세계관", "규칙", "마법", "금기", "비용"]),
      rubric("성장 보상의 단계", "실패, 훈련, 선택, 보상이 회차별로 누적됨", "근거 없는 각성으로 갈등이 해소됨", "성장 전후의 한계와 다음 장벽을 회차 계획에 명시하세요.", ["성장", "훈련", "각성", "보상"]),
      rubric("탐험 목표의 선명도", "장소 이동마다 목표와 발견이 분명함", "세계관 소개가 목표 없는 관광처럼 보임", "각 장소에 얻는 단서, 잃는 것, 다음 목적지를 연결하세요.", ["탐험", "목표", "장소", "발견"]),
      rubric("동료 관계의 기능", "동료가 능력, 가치관, 선택 갈등을 분담함", "동료가 설명 담당이나 전투 보조로만 남음", "동료별 욕망과 갈등 기능을 인물표에 추가하세요.", ["동료", "관계", "가치관", "갈등"])
    ],
    readerExpectations: ["명확한 목표", "성장 보상", "세계의 비밀"],
    avoidTurns: ["능력 규칙 붕괴", "목표 없는 설정 나열"],
    foreshadowing: { density: "medium", maxSetupToPayoffEpisodes: 8, recommendedCallbackEveryEpisodes: 4 },
    keywords: ["판타지", "마법", "마법사", "탑", "왕국", "용", "던전", "성검"]
  },
  {
    id: "modern-fantasy",
    label: "현대판타지",
    defaultTags: ["현대판타지", "헌터", "시스템", "게이트", "성장"],
    planningFocus: ["현실 규칙과 초현실 규칙의 충돌", "성장 곡선", "보상 구조"],
    planningRubric: [
      rubric("현실 반응과 초현실 충돌", "사회, 직장, 가족, 제도가 초현실 사건에 반응함", "현실 배경이 능력 과시 무대로만 쓰임", "능력 공개가 현실 관계와 제도에 주는 영향을 추가하세요.", ["현실", "사회", "게이트", "헌터"]),
      rubric("보상 구조의 명확성", "위험, 성취, 보상이 독자가 예측 가능한 규칙으로 연결됨", "보상이 작가 편의로 지급됨", "보상 조건과 실패 비용을 시스템 규칙에 명시하세요.", ["보상", "시스템", "랭크", "성취"]),
      rubric("성장 곡선의 압박", "강해질수록 더 큰 비용과 적이 등장함", "성장만 있고 압박이 약해짐", "새 능력마다 대응하는 약점과 적응 실패를 배치하세요.", ["성장", "압박", "약점", "랭커"]),
      rubric("초반 사건 진입", "1화에서 일상 균열과 능력 hook이 빠르게 발생함", "도입이 설명과 과거사에 오래 머뭄", "첫 회차의 게이트/각성/위기 발생 시점을 앞당기세요.", ["1화", "각성", "위기", "게이트"])
    ],
    readerExpectations: ["빠른 사건 진입", "능력 성장", "현실 보상"],
    avoidTurns: ["무근거 파워업", "현실 사회 반응 생략"],
    foreshadowing: { density: "medium", maxSetupToPayoffEpisodes: 6, recommendedCallbackEveryEpisodes: 3 },
    keywords: ["현대판타지", "헌터", "게이트", "각성", "랭커", "회귀자", "탑"]
  },
  {
    id: "martial-arts",
    label: "무협",
    defaultTags: ["무협", "강호", "문파", "복수", "수련"],
    planningFocus: ["문파 관계", "수련 단계", "은원", "강호 질서"],
    planningRubric: [
      rubric("은원의 명확성", "복수, 빚, 의리가 인물 선택을 지속적으로 압박함", "명분 없는 대결이 반복됨", "주요 대결마다 은원과 대가를 한 줄로 붙이세요.", ["은원", "복수", "의리", "빚"]),
      rubric("무공 단계의 일관성", "수련, 깨달음, 한계 돌파가 단계적으로 보임", "무공 단계가 장면마다 편의적으로 바뀜", "무공 단계표와 승패 조건을 Story Bible에 고정하세요.", ["무공", "수련", "단계", "깨달음"]),
      rubric("문파/세력 구도", "문파 간 이해관계가 사건 목표와 연결됨", "세력명이 많지만 기능이 구분되지 않음", "세력별 목표, 금기, 대표 인물을 정리하세요.", ["문파", "세력", "강호", "질서"]),
      rubric("사제/동료 관계", "사제, 동료, 적수가 성장 선택의 거울 역할을 함", "관계가 전투 후 칭찬/비난에만 머묾", "관계별 가르침, 배신 가능성, 빚을 추가하세요.", ["사부", "제자", "동료", "적수"])
    ],
    readerExpectations: ["명확한 은원", "무공 성장", "세력 구도"],
    avoidTurns: ["무공 단계 불일치", "명분 없는 복수"],
    foreshadowing: { density: "medium", maxSetupToPayoffEpisodes: 7, recommendedCallbackEveryEpisodes: 3 },
    keywords: ["무협", "강호", "문파", "무림", "검객", "사부", "제자", "비급"]
  },
  {
    id: "mystery",
    label: "미스터리/스릴러",
    defaultTags: ["미스터리", "스릴러", "단서", "반전", "복선"],
    planningFocus: ["단서 공개 순서", "용의자 동기", "정보 비대칭", "반전 근거"],
    planningRubric: [
      rubric("공정한 단서 설계", "정답 단서가 초반부터 변형되어 노출됨", "결말 단서가 후반에 새로 튀어나옴", "진상 단서, 오도 단서, 재해석 단서를 구분해 회차별로 배치하세요.", ["단서", "증거", "복선", "계약서", "반지"]),
      rubric("용의자 동기와 알리바이", "용의자마다 욕망, 거짓말, 시간표가 구분됨", "범인이 밝혀져도 왜 그랬는지 약함", "주요 용의자별 동기, 알리바이 공백, 거짓말을 표로 분리하세요.", ["용의자", "동기", "알리바이", "거짓말"]),
      rubric("정보 비대칭의 유지", "독자, 주인공, 상대 인물이 아는 정보가 다름", "주요 인물이 알아야 할 정보를 너무 일찍 알게 됨", "회차별 공개 정보와 숨길 정보를 knowledge rule로 고정하세요.", ["정보", "비대칭", "비밀", "공개"]),
      rubric("반전의 재해석 가능성", "반전 후 이전 장면의 의미가 바뀜", "반전이 충격만 있고 앞 장면과 연결되지 않음", "반전이 회수할 이전 대사, 소품, 알리바이를 연결하세요.", ["반전", "재해석", "회수", "진범"])
    ],
    readerExpectations: ["공정한 단서", "긴장 유지", "납득 가능한 반전"],
    avoidTurns: ["근거 없는 범인 공개", "우연으로만 해결되는 사건"],
    foreshadowing: { density: "high", maxSetupToPayoffEpisodes: 4, recommendedCallbackEveryEpisodes: 2 },
    keywords: ["미스터리", "스릴러", "살인", "진범", "용의자", "단서", "알리바이", "비밀"]
  },
  {
    id: "bl",
    label: "BL",
    defaultTags: ["BL", "여성향", "관계", "감정선", "후회"],
    planningFocus: ["관계 감정선", "말투 차이", "정보 비대칭", "후회/재접근 타이밍"],
    planningRubric: [
      rubric("관계 긴장의 단계", "의심, 보호, 끌림, 후회가 회차별로 단계 변화함", "관계가 갑자기 가까워지거나 멀어짐", "관계 상태를 회차별 axis로 기록하고 변화 근거를 붙이세요.", ["관계", "의심", "보호", "후회"]),
      rubric("말투와 거리감", "인물별 호칭, 문장 길이, 회피 방식이 구분됨", "대사가 서로의 목소리로 섞임", "인물별 voice anchor와 금지 표현을 인물표에 추가하세요.", ["말투", "호칭", "거리감", "대사"]),
      rubric("정보 비대칭과 신뢰", "숨긴 정보가 신뢰와 갈등을 동시에 움직임", "비밀이 사건 장치로만 쓰이고 감정에 영향이 없음", "비밀 공개 전후의 신뢰 변화와 행동 비용을 설계하세요.", ["정보", "비밀", "신뢰", "갈등"]),
      rubric("감정 보상과 후회 타이밍", "상처, 자각, 사과, 재접근이 충분히 지연됨", "후회와 화해가 같은 회차에서 처리됨", "사과 전 실패 장면과 회복 행동을 별도 회차로 분리하세요.", ["감정", "보상", "사과", "재접근"])
    ],
    readerExpectations: ["캐릭터 케미", "감정 보상", "관계 긴장"],
    avoidTurns: ["감정 변화 근거 생략", "관계 갈등을 사건 설명으로 대체"],
    foreshadowing: { density: "medium", maxSetupToPayoffEpisodes: 5, recommendedCallbackEveryEpisodes: 2 },
    keywords: ["BL", "비엘", "남자", "공", "수", "후회공", "집착공", "여성향 BL"]
  },
  {
    id: "women-oriented",
    label: "여성향",
    defaultTags: ["여성향", "관계", "감정선", "캐릭터", "서사"],
    planningFocus: ["관계 축", "감정 보상", "캐릭터 선택의 설득력"],
    planningRubric: [
      rubric("캐릭터 선택의 설득력", "주요 선택이 욕망, 상처, 성장과 연결됨", "사건 때문에 인물이 끌려다님", "각 주역의 선택 이유와 잃는 것을 인물표에 적으세요.", ["선택", "욕망", "상처", "성장"]),
      rubric("감정 보상의 설계", "긴장, 인정, 보호, 해방 같은 보상이 단계적으로 옴", "보상이 없거나 한 번에 몰림", "초반, 중반, 후반 감정 보상을 분산 배치하세요.", ["감정", "보상", "인정", "해방"]),
      rubric("관계 축의 다양성", "로맨스 외에도 가족, 동료, 라이벌 관계가 기능함", "관계가 한 축으로만 소비됨", "관계별 갈등과 보상 기능을 구분하세요.", ["관계", "가족", "동료", "라이벌"]),
      rubric("사건과 감정선의 결합", "사건 해결이 감정 변화의 근거가 됨", "사건은 사건대로, 감정은 독백으로만 진행됨", "사건 장면마다 감정 변화의 전후 상태를 붙이세요.", ["사건", "감정선", "근거", "변화"])
    ],
    readerExpectations: ["감정 몰입", "캐릭터 매력", "관계 변화"],
    avoidTurns: ["감정선 없는 사건 전개", "관계 변화의 근거 부족"],
    foreshadowing: { density: "medium", maxSetupToPayoffEpisodes: 5, recommendedCallbackEveryEpisodes: 2 },
    keywords: ["여성향", "여주", "남주", "감정선", "후회", "집착"]
  },
  {
    id: "game-fantasy",
    label: "게임판타지",
    defaultTags: ["게임판타지", "시스템", "퀘스트", "레벨", "성장"],
    planningFocus: ["규칙 일관성", "성장 보상", "미션 구조", "메타 규칙"],
    planningRubric: [
      rubric("시스템 규칙의 예측 가능성", "스킬, 레벨, 퀘스트 조건이 일관됨", "필요할 때마다 새 규칙이 추가됨", "핵심 시스템 규칙과 예외 조건을 Story Bible에 고정하세요.", ["시스템", "규칙", "스킬", "레벨"]),
      rubric("퀘스트 목표와 선택", "미션이 선택, 대가, 실패 가능성을 포함함", "퀘스트가 보상 지급 장치로만 쓰임", "주요 퀘스트마다 선택지와 실패 결과를 추가하세요.", ["퀘스트", "미션", "선택", "실패"]),
      rubric("성장 보상의 체감", "수치 상승이 장면 해결 방식 변화로 드러남", "레벨 숫자만 오르고 서사가 바뀌지 않음", "새 능력이 갈등 해결을 어떻게 바꾸는지 장면으로 표시하세요.", ["성장", "보상", "레벨", "능력"]),
      rubric("메타 규칙과 서사 연결", "게임 규칙의 비밀이 세계관/인물 목표와 연결됨", "메타 설정이 설명으로만 존재함", "시스템 비밀이 인물 선택을 바꾸는 회차를 설계하세요.", ["메타", "비밀", "세계관", "NPC"])
    ],
    readerExpectations: ["명확한 규칙", "보상 루프", "전략적 선택"],
    avoidTurns: ["수치만 있고 서사가 없는 성장", "규칙을 깨는 편의적 해결"],
    foreshadowing: { density: "medium", maxSetupToPayoffEpisodes: 6, recommendedCallbackEveryEpisodes: 3 },
    keywords: ["게임판타지", "게임", "시스템", "레벨", "스킬", "퀘스트", "NPC"]
  }
];

function topicScore(topic: string, preset: GenrePreset): number {
  return preset.keywords.reduce((score, keyword) => {
    if (topic.toLowerCase().includes(keyword.toLowerCase())) {
      return score + (keyword.length > 3 ? 3 : 2);
    }
    return score;
  }, 0);
}

export function inferGenrePreset(topic: string): GenrePreset {
  const scored = GENRE_PRESETS
    .map((preset) => ({ preset, score: topicScore(topic, preset) }))
    .sort((a, b) => b.score - a.score);

  const best = scored[0];
  if (best && best.score > 0) {
    return best.preset;
  }

  return GENRE_PRESETS.find((preset) => preset.id === "mystery") ?? GENRE_PRESETS[0];
}

export function genrePresetLabels(): string[] {
  return GENRE_PRESETS.map((preset) => preset.label);
}

export function genrePresetById(id: GenrePresetId): GenrePreset {
  return GENRE_PRESETS.find((preset) => preset.id === id) ?? GENRE_PRESETS[0];
}
