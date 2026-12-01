# 아틀라스 프로토타입 (atlas2)

감사(audit)에서 드러난 결함을 구조적으로 고친 **실제 동작하는** 재구축 버전입니다.
기존 `atlas-service`의 Next.js 인프라만 재사용하고, 프론트와 AI 코어는 새로 작성했습니다.

## 실행

```bash
cd atlas-service
npm run dev            # http://localhost:3000
# 또는 프로덕션
npm run build && npx next start -p 3100
```

대량 파일 가져오기는 별도 워커가 필요합니다.

```bash
npm run atlas2:import-worker:run
```

- 채팅 키는 `atlas-service/env`에서 읽습니다. 기능별 1순위는 분석·개요·점검 `gemini-3.8-flash`, 물어보기·아이디어 `solar-pro4`, 문장 편집 `deepseek-flash`입니다. 해당 키가 없으면 같은 기능의 다음 모델로 떨어집니다.
- 의미 검색은 `UPSTAGE_API_KEY`가 있으면 Solar Embedding 2, 없으면 OpenAI 임베딩입니다.
- 키가 없거나 호출 실패 시 **장르 중립 결정론 폴백**으로 자동 전환되고, UI에 `간편 모드` 배지가 표시됩니다.
- 작품 데이터는 Postgres(`DATABASE_URL`)가 있으면 테이블에 저장하고, 없으면 `atlas-service/.atlas-data/*.json`에 둡니다. 가져오기 원본 파일은 객체 저장소 또는 `.atlas-data/imports`에 둡니다.

## 작업실 흐름

홈은 원고가 중심입니다. 설정집 / 묻기 / 점검 / 개요는 곁창(독)이고, 새로 찾은 설정은 인박스 배지로 열립니다. 제출 자료와 원본은 작품 메뉴에 있습니다.

1. **원고 쓰기** — 회차별 자동 저장, 숨김/닫기 keepalive 저장, 선택 문장 AI 편집 제안. 버튼은 **맞아요 / 아니에요**, 상태는 **확인 대기 / 확인됨 / 아님**.
2. **가져오기** — 붙여넣기와 `.txt/.md/.docx/.pdf/.hwpx`. 파일 한 개는 동기 `from-manuscript`로 바로 채워진 작업실을 엽니다. 여러 파일은 배치 워커가 처리합니다. 파일 하나는 회차 하나로 저장합니다(자동 분할 없음). 한 파일에 회차 제목이 여러 개 보이면 미리보기와 편집기에서 알리고, 작가가 편집기의 "여기서 회차 나누기"로 직접 나눕니다. `.hwp`는 한글에서 HWPX로 저장해 올리도록 안내합니다.
3. **설정 확인** — 추출된 문장은 작가가 고르기 전까지 후보입니다.
4. **물어보기 / 점검 / 개요** — 확인한 설정과 자료를 근거로 답하고, 원고가 충분할 때만 개요를 제안합니다.
5. **제출 패키지** — Markdown + 한글 정상 DOCX. 고른 설정과 회차 개요만 들어갑니다.

선택 영역 AI 도움은 문장 다듬기, 명확화, 문체 유지, 중복·어색함 진단, 설정 충돌 확인으로 제한합니다. 서버는 제안만 반환하며 작가가 대안을 승인하기 전에는 원고를 변경하지 않습니다.

## 감사 결함 대비 수정

| 감사 결함 | 수정 |
| --- | --- |
| A1: 에이전트가 LLM 결과를 버림 | `ai.ts`가 모델 JSON을 검증·매핑해 **실제 구조화 출력으로 사용**. `fallback` 플래그를 UI에 정직하게 노출 |
| A2: canon 추출이 데모 고유명사 하드코딩 | 엔진·프롬프트에 고정 인물/설정 **전무**. 임의 장르/작품에서 동작 |
| A3/A4: 장면·독자 하드코딩 | 프로토타입 범위(핵심 창작 흐름)에서 제외 |
| A5: 가짜 벡터를 "의미 검색"으로 표기 | 검색을 **어휘 겹침**으로 정직하게 구현·표기. 실제 임베딩 provider 주입 지점만 남김 |
| B1: PDF 한글 | PDF/HWPX 추출 + 줄바꿈 복구. 제출물은 **DOCX(UTF-8, 한글 정상)** + Markdown |
| B3: 지식 검사 부정문 오탐 | LLM·폴백 모두 **polarity 비교**로 수정 |

## 파일 구조

- `src/lib/atlas2/` — `types · llm · store · text · retrieval · engine(폴백) · prompts · ai · export · novel-import · imports`
- `src/app/api/atlas2/` — `projects/from-manuscript · from-batch · manuscripts · assist · analyze · import-batches`
- `src/app/{layout,page,globals.css}` · `src/app/w/[projectId]/` — 작업실
- `src/components/atlas2/{LandingV2.tsx, Studio.tsx, Workspace.tsx, client.ts}`

> 홈은 `LandingV2`만 씁니다. 예전 `Landing.tsx`는 제거했습니다. `src/components/AtlasWorkspace.tsx`와 `src/app/api/*`(atlas2 외)는 레거시 atlas-1 표면이며 atlas2 작업실은 쓰지 않습니다.

## 데이터 수집 (제품 지표·IR)

- 저장소: `atlas_product_events`(서버·클라이언트 행동 이벤트), `atlas_user_daily_activity`(사용자×일: 활동·AI·작성량·활동 시간), `atlas_writing_daily`(사용자×작품×일 글자 증감), `atlas_user_consents`(동의 이력, 현재값은 `atlas_user_consent_current`), `atlas_user_profiles`(온보딩 설문), `atlas_user_attribution`(첫·마지막 유입), `atlas_feedback`(의견·NPS). 마이그레이션 `0021`.
- 서버 이벤트: `src/lib/atlas-route-tracking.ts`의 `trackRoute`가 atlas2 라우트마다 `<기능>` / `<기능>.failed` 이벤트를 남깁니다. 응답에서 숫자·종류만 뽑고 원고 텍스트는 넣지 않습니다.
- 클라이언트 이벤트: `src/lib/atlas-client-analytics.ts` → `POST /api/events`(동일 출처, 64KB, 접두어 허용 목록, 브라우저당 분당 120회). 쿠키 `atlas_aid`(400일)·`atlas_sid`(30분). 자동화 브라우저(webdriver)는 `?analytics=1`이 없으면 수집하지 않습니다.
- 동의: 세션 로그인 후 필수(이용약관·개인정보) 동의 전에는 작업실을 쓸 수 없습니다. 정책 문구를 바꾸면 `src/lib/atlas-policy.ts`의 `ATLAS_POLICY_VERSION`을 올리세요. 모두에게 다시 묻습니다.
- AI 요청 기록(`atlas_llm_traces`, 원고 포함): 기본 30일, `ai_content` 동의자는 365일 보관 후 자동 삭제. 작품·계정 삭제 시 트리거로 함께 삭제.
- 지표: `/admin` → 성장 지표. CSV는 `/api/admin/growth/export?dataset=users|daily|cohorts|events|writing|feedback&days=90`. QA·베타 운영자·`ATLAS_PLATFORM_ADMINS`·`ATLAS2_INTERNAL_ACTORS` 계정은 기본 제외(`internal=1`로 포함).
- `/privacy`의 책임자·연락처는 `ATLAS_PRIVACY_OFFICER`, `ATLAS_PRIVACY_CONTACT_EMAIL`로 채웁니다.
