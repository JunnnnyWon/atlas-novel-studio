<div align="center">

# ATLAS

### 쓴 문장이 기준이 됩니다

웹소설 작가를 위한 집필 작업실입니다.<br>
원고에서 인물·설정·복선을 찾아 출처와 함께 정리하고, 새 회차가 앞 내용과 어긋나면 알려 줍니다.

[서비스 바로가기](https://atlas-novel.online) · [주요 기능](#주요-기능) · [만든 사람들](#만든-사람들) · [실행 방법](#실행-방법)

![Next.js](https://img.shields.io/badge/Next.js-15-000000?logo=nextdotjs)
![React](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-pgvector-4169E1?logo=postgresql&logoColor=white)

<img src="docs/images/landing.png" alt="ATLAS 소개 화면" width="840">

</div>

## 프로젝트 소개

ATLAS는 **전공 간 융복합 프로젝트**로 만든 서비스입니다. 웹소설 전공과 개발 전공이 함께 작업했습니다.

연재가 길어지면 작가는 앞 회차에서 정한 것을 계속 기억해야 합니다. 누가 어떤 비밀을 아는지, 어떤 복선을 아직 거두지 않았는지 놓치기 쉽습니다. ATLAS는 글을 대신 쓰지 않고, 작가가 이미 쓴 문장을 근거로 이 기억을 돕습니다.

| 원칙 | 서비스에서 지키는 방법 |
|---|---|
| 작가가 고르기 전에는 설정이 아닙니다 | AI가 찾은 내용은 후보로만 남고, ‘맞아요’를 누른 것만 설정집에 들어갑니다. |
| 근거 없는 문장은 쓰지 않습니다 | 후보와 답변에 몇 화, 몇 번째 문단인지 출처를 붙입니다. |
| AI는 원고를 바꾸지 않습니다 | 바뀔 부분만 제안하고, 적용은 작가가 직접 합니다. |
| AI가 없을 때도 정직합니다 | 모델에 연결되지 않으면 규칙 기반 분석으로 바꾸고 화면에 표시합니다. |

## 주요 기능

### 원고 작업실

회차 목록, 원고, 도우미를 한 화면에 둡니다. 자동 저장, 버전 기록과 복원, 회차 나누기를 지원하고 TXT·Markdown·Word·PDF·HWPX 원고를 가져올 수 있습니다.

<img src="docs/images/studio.png" alt="회차 목록과 원고 편집기가 있는 작업실 화면" width="840">

### 새로 찾은 설정

원고에서 인물·설정·사건·관계 후보를 찾아 원문 위치와 함께 보여 줍니다. 작가는 ‘맞아요’, ‘아니에요’, ‘수정’ 중에서 고릅니다.

<img src="docs/images/inbox.png" alt="원문 근거가 붙은 설정 후보를 확인하는 화면" width="840">

### 물어보기와 점검

‘이 인물이 그 사실을 알고 있어?’처럼 물으면 판정, 결론, 근거를 나누어 답합니다. 점검은 새 회차가 확인된 설정이나 앞 회차와 부딪치는 곳을 찾습니다.

<img src="docs/images/ask.png" alt="작품 내용을 질문하는 물어보기 화면" width="840">

### 투고 자료

확인한 설정과 회차 내용을 공모전, CP 검토, 연재 제안 자료로 묶어 Word와 Markdown으로 내보냅니다. 전체 백업도 할 수 있습니다.

## 협업 과정

1. **실제 집필 흐름을 기준으로 잡았습니다.** 회차 이어 쓰기, 설정 확인, 투고까지 작가가 거치는 순서대로 화면을 구성했습니다.
2. **실제 원고로 점검했습니다.** HWPX·PDF 원고를 넣어 보며 회차 제목 인식, 줄바꿈 복원, 설정 찾기의 문제를 고쳤습니다.
3. **베타 피드백을 기능에 반영했습니다.** 제목 추천, 설정 추출 범위, 문장·대사 다듬기, 물어보기 안내를 개선했습니다.

> 점검에 쓴 원고는 작가의 저작물이라 이 저장소에 넣지 않았습니다. 화면과 테스트에는 새로 만든 예문과 데모 작품만 씁니다.

## 만든 사람들

<!-- 팀원 정보를 받으면 아래 표를 채웁니다. 실명과 링크는 본인 동의를 받은 경우에만 적습니다. -->

| 이름 | 전공 | 맡은 역할 | 링크 |
|---|---|---|---|
| _작성 예정_ | 웹소설 | _작성 예정_ | |
| _작성 예정_ | 웹소설 | _작성 예정_ | |
| [JunnnnyWon](https://github.com/JunnnnyWon) | 개발 | 서비스 개발과 배포 | [GitHub](https://github.com/JunnnnyWon) |

## 기술 구성

```mermaid
flowchart LR
  W["작가"] --> UI["작업실<br>Next.js · React · TipTap"]
  UI --> API["API Routes"]
  API --> DB[("PostgreSQL<br>pgvector")]
  API --> OBJ[("객체 저장소<br>원본 파일")]
  API --> R["근거 검색"]
  R --> M["모델 라우터"]
  M --> G["Gemini"]
  M --> S["Solar"]
  M --> D["DeepSeek"]
  M -. 연결 실패 .-> L["규칙 기반 분석"]
```

| 영역 | 사용 기술 |
|---|---|
| 화면 | Next.js 15, React 19, TypeScript, TipTap |
| 저장 | PostgreSQL + pgvector, S3 호환 객체 저장소, 로컬 파일 모드 |
| AI | 기능별 모델 체인(Gemini · Solar · DeepSeek), 실패 시 규칙 기반 분석 |
| 품질 | Vitest, Playwright E2E·시각 회귀, PostgreSQL 통합 테스트, GitHub Actions |
| 배포 | Docker Compose, Caddy |

## 실행 방법

Node.js 22가 필요합니다. API 키 없이도 규칙 기반 분석으로 동작합니다.

```bash
npm install
npm run dev
```

브라우저에서 `http://localhost:3000`을 엽니다. 테스트는 아래 명령으로 실행합니다.

```bash
npm test
npm run lint
npm run typecheck
npm run build
```

API 키와 비밀번호는 저장소에 넣지 않습니다. 필요한 변수 이름은 [.env.oracle.example](.env.oracle.example)에 있고, 실제 값은 Git이 무시하는 `.env` 계열 파일에 둡니다.

## 저장소 안내

| 위치 | 내용 |
|---|---|
| [`src/app`](src/app) | 화면과 API |
| [`src/components/atlas2`](src/components/atlas2) | 작업실 화면 구성 요소 |
| [`src/lib/atlas2`](src/lib/atlas2) | 원고 가져오기, 설정 찾기, 근거 검색, 점검, 내보내기 |
| [`db/migrations`](db/migrations) | 데이터베이스 변경 이력 |
| [`e2e`](e2e) | 브라우저 테스트 |
| [`demo-assets`](demo-assets) | AI로 만든 데모 작품 「새벽의 기록관」 |
| [`docs`](docs) | [작업실 설계](docs/atlas2.md), [기술 참고서](docs/technical-reference.md), [롤아웃](docs/atlas2-rollout.md) |

## 저작권

별도 라이선스를 두지 않았습니다. 코드와 자료의 권리는 프로젝트 참여자에게 있으며, 열람 외의 복제·배포·수정은 허락을 받아야 합니다. 소개 화면의 이미지와 영상, 데모 작품은 생성형 AI로 만들었습니다.
