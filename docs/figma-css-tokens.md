# Figma ↔ CSS 토큰 매핑

정본은 [`src/app/globals.css`](../src/app/globals.css) `:root` 변수입니다. Figma 토큰 이름은 같은 CSS 커스텀 프로퍼티를 씁니다.

| Figma / CSS | 역할 |
|---|---|
| `--ink` | 스튜디오 바탕 |
| `--ink-2` | 패널 표면 |
| `--ink-3` | hover / inset |
| `--paper` | 원고 읽기 면 |
| `--paper-ink` | 원고 위 글자 |
| `--fg` | 기본 글자 |
| `--fg-mid` | 보조 글자 |
| `--fg-dim` | 메타 글자 |
| `--line` | 약한 구분선 |
| `--line-strong` | 강한 구분선 |
| `--verdigris` | 유일한 강조색 |
| `--verdigris-deep` | 강조 눌림 |
| `--verdigris-glow` | 강조 잔광 |
| `--amber` | 경고 / 복선 |
| `--vermilion` | 치명 / 위반 |
| `--space-1` … `--space-12` | 8px 기반 간격 |
| `--text-2xs` … `--text-3xl` | 타입 스케일 |
| `--control-h` | 기본 컨트롤 높이 |
| `--studio-inset` | 스튜디오 좌우 여백 |
| `--measure-manuscript` | 원고 줄 길이 |

랜딩 외 gradient / glass / custom cursor는 쓰지 않습니다. Visual QA 기준은 Playwright 스크린샷입니다.
