"use client";

import { useCallback, useEffect, useState } from "react";
import type { GrowthReport } from "@/lib/atlas-admin-growth";
import { ONBOARDING_QUESTIONS } from "@/lib/atlas-policy";

const RANGES = [7, 30, 90, 180];
const EXPORTS: Array<{ dataset: string; label: string }> = [
  { dataset: "users", label: "사용자별 지표" },
  { dataset: "daily", label: "일별 추이" },
  { dataset: "cohorts", label: "주간 코호트" },
  { dataset: "events", label: "원시 이벤트" },
  { dataset: "writing", label: "일별 작성량" },
  { dataset: "feedback", label: "의견·NPS" },
];

const EVENT_LABELS: Record<string, string> = {
  "project.created": "작품 생성",
  "project.opened": "작품 열기",
  "chapter.created": "회차 만들기",
  "chapter.opened": "회차 열기",
  "chapter.version_saved": "버전 저장",
  "chapter.split": "회차 나누기",
  "chapter.merged": "회차 합치기",
  "chapter.deleted": "회차 삭제",
  "chapter.analyzed": "설정 찾기(분석)",
  "review.run": "원고 점검",
  "assist.requested": "문장 다듬기 요청",
  "assist.applied": "AI 제안 적용",
  "ask.asked": "물어보기",
  "canon.approve": "설정 승인",
  "canon.reject": "설정 거절",
  "export.created": "내보내기",
  "import.previewed": "가져오기 미리보기",
  "import.batch_created": "여러 파일 가져오기",
  "auth.login": "로그인",
  "auth.signup": "가입",
  "onboarding.completed": "설문 완료",
  "consent.saved": "동의 저장",
  "feedback.submitted": "의견 보내기",
};

function label(name: string) {
  const failed = name.endsWith(".failed");
  const base = failed ? name.slice(0, -".failed".length) : name;
  const text = EVENT_LABELS[base] ?? base;
  return failed ? `${text} 실패` : text;
}

function answerLabel(questionId: string, value: string) {
  return ONBOARDING_QUESTIONS.find((question) => question.id === questionId)?.options.find((option) => option.value === value)?.label ?? value;
}

function questionLabel(questionId: string) {
  return ONBOARDING_QUESTIONS.find((question) => question.id === questionId)?.title ?? questionId;
}

function n(value: number | null | undefined) {
  return value == null ? "—" : value.toLocaleString("ko-KR");
}

function pct(value: number | null | undefined) {
  return value == null ? "—" : `${value}%`;
}

function Bar({ value, max }: { value: number; max: number }) {
  return <div className="admin-bar"><i style={{ width: `${max > 0 && value > 0 ? Math.max(2, (value / max) * 100) : 0}%` }} /></div>;
}

function heat(pctValue: number) {
  const alpha = Math.min(1, pctValue / 100);
  return { background: `rgba(47, 111, 102, ${0.08 + alpha * 0.72})`, color: alpha > 0.55 ? "#fff" : "inherit" };
}

export function AdminGrowth() {
  const [days, setDays] = useState(30);
  const [includeInternal, setIncludeInternal] = useState(false);
  const [report, setReport] = useState<GrowthReport | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/growth?days=${days}${includeInternal ? "&internal=1" : ""}`, { credentials: "include" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.reason || data.error || "불러오지 못했습니다.");
      setReport(data as GrowthReport);
    } catch (loadError) {
      setError((loadError as Error).message);
    } finally {
      setBusy(false);
    }
  }, [days, includeInternal]);

  useEffect(() => { void load(); }, [load]);

  const setFeedbackStatus = async (id: string, status: string) => {
    const response = await fetch("/api/admin/feedback", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ id, status }),
    });
    if (response.ok) setReport((current) => current && ({ ...current, feedback: current.feedback.map((item) => item.id === id ? { ...item, status } : item) }));
  };

  const exportHref = (dataset: string) => `/api/admin/growth/export?dataset=${dataset}&days=${Math.max(days, 90)}${includeInternal ? "&internal=1" : ""}`;

  if (error) return <section className="admin-panel"><h2>성장 지표</h2><p className="admin-muted">{error}</p></section>;
  if (!report) return <p className="admin-muted">불러오는 중…</p>;

  const s = report.summary;
  const maxDaily = Math.max(1, ...report.daily.map((row) => row.activeUsers));
  const maxSignup = Math.max(1, ...report.daily.map((row) => row.signups));
  const maxChars = Math.max(1, ...report.daily.map((row) => row.charsAdded));
  const funnelTop = Math.max(1, report.funnel[0]?.users ?? 0);
  const kpis = [
    { k: "가입자", v: n(s.totalUsers), d: `${report.days}일 신규 ${n(s.newUsers)}` },
    { k: "DAU / WAU / MAU", v: `${n(s.dau)} / ${n(s.wau)} / ${n(s.mau)}`, d: `고착도(DAU/MAU) ${pct(s.stickinessPct)}` },
    { k: "리텐션", v: `${pct(report.retention.d1.pct)} · ${pct(report.retention.d7.pct)}`, d: `D1 · W1 · 재방문 ${pct(report.retention.returned.pct)}` },
    { k: "작성 분량", v: `${n(s.charsAdded)}자`, d: `작가 ${n(s.writers)}명 · 중앙값 ${n(report.writing.medianPerWriter)}자` },
    { k: "AI 실행", v: n(s.aiRuns), d: `활성 작가당 ${s.activeInWindow ? (s.aiRuns / s.activeInWindow).toFixed(1) : "0"}회` },
    { k: "방문", v: `${n(s.visitors)}명`, d: `세션 ${n(s.sessions)} · 페이지뷰 ${n(s.pageViews)}` },
    { k: "작품", v: n(s.liveProjects), d: `${report.days}일 신규 ${n(s.newProjects)}` },
    { k: "NPS", v: s.nps.score == null ? "—" : String(s.nps.score), d: `응답 ${n(s.nps.responses)} · 평균 ${s.nps.average ?? "—"} · 의견 ${n(s.feedback)}` },
    { k: "활동 시간", v: `${s.activeHours}시간`, d: `이벤트 ${n(s.events)}건` },
  ];

  return (
    <>
      <div className="admin-filters">
        {RANGES.map((range) => (
          <button key={range} type="button" aria-pressed={days === range} onClick={() => setDays(range)}>{range}일</button>
        ))}
        <label className="admin-muted">
          <input type="checkbox" checked={includeInternal} onChange={(event) => setIncludeInternal(event.target.checked)} /> 내부·QA 계정 포함
        </label>
        <span className="admin-muted">{busy ? "불러오는 중…" : `제외된 내부 계정 ${report.internalExcluded}개 · ${new Date(report.generatedAt).toLocaleString("ko-KR")}`}</span>
      </div>

      <section className="admin-kpis" aria-label="성장 핵심 지표">
        {kpis.map((kpi) => (
          <div key={kpi.k} className="admin-kpi ok"><span className="k">{kpi.k}</span><span className="v">{kpi.v}</span><span className="d">{kpi.d}</span></div>
        ))}
      </section>

      <section className="admin-panel">
        <h2>데이터 내보내기 (CSV · 최소 90일)</h2>
        <div className="admin-filters">
          {EXPORTS.map((item) => <a key={item.dataset} className="admin-linkish" href={exportHref(item.dataset)} download>{item.label}</a>)}
        </div>
        <p className="admin-muted">이메일은 연락 동의자만 표시됩니다. 원고 내용은 어떤 파일에도 들어가지 않습니다.</p>
      </section>

      <div className="admin-grid">
        <section className="admin-panel">
          <h2>가입 → 활성화 퍼널 ({report.days}일 가입자)</h2>
          <div className="admin-bars">
            {report.funnel.map((step) => (
              <div className="admin-bar-row" key={step.id}>
                <span>{step.label}</span>
                <Bar value={step.users} max={funnelTop} />
                <span className="admin-mono">{n(step.users)} · {pct(step.pct)}</span>
              </div>
            ))}
          </div>
        </section>
        <section className="admin-panel">
          <h2>리텐션</h2>
          <table className="admin-table">
            <thead><tr><th>구간</th><th>유지</th><th>대상</th><th>비율</th></tr></thead>
            <tbody>
              {([["D1 (다음 날)", report.retention.d1], ["W1 (7~13일)", report.retention.d7], ["M1 (28~34일)", report.retention.d30], ["가입 후 재방문", report.retention.returned]] as const).map(([name, row]) => (
                <tr key={name}><td>{name}</td><td className="admin-mono">{n(row.users)}</td><td className="admin-mono">{n(row.base)}</td><td className="admin-mono">{pct(row.pct)}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      <section className="admin-panel">
        <h2>주간 코호트 리텐션 (최근 12주 가입)</h2>
        <table className="admin-table admin-cohort">
          <thead><tr><th>가입 주</th><th>인원</th>{Array.from({ length: 12 }, (_, index) => <th key={index}>W{index}</th>)}</tr></thead>
          <tbody>
            {report.cohorts.map((cohort) => (
              <tr key={cohort.week}>
                <td className="admin-mono">{cohort.week}</td>
                <td className="admin-mono">{cohort.size}</td>
                {Array.from({ length: 12 }, (_, index) => {
                  const value = cohort.retainedPct[index];
                  return <td key={index} className="admin-mono" style={value == null ? undefined : heat(value)}>{value == null ? "" : `${value}%`}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {report.cohorts.length === 0 && <p className="admin-muted">최근 12주 가입자가 없습니다.</p>}
      </section>

      <section className="admin-panel">
        <h2>일별 추이</h2>
        <table className="admin-table">
          <thead><tr><th>날짜</th><th>활성</th><th></th><th>가입</th><th></th><th>작성(자)</th><th></th><th>AI</th><th>방문</th><th>세션</th><th>작품</th></tr></thead>
          <tbody>
            {[...report.daily].reverse().map((row) => (
              <tr key={row.day}>
                <td className="admin-mono">{row.day?.slice(5)}</td>
                <td className="admin-mono">{row.activeUsers}</td><td style={{ width: "12%" }}><Bar value={row.activeUsers} max={maxDaily} /></td>
                <td className="admin-mono">{row.signups}</td><td style={{ width: "10%" }}><Bar value={row.signups} max={maxSignup} /></td>
                <td className="admin-mono">{n(row.charsAdded)}</td><td style={{ width: "12%" }}><Bar value={row.charsAdded} max={maxChars} /></td>
                <td className="admin-mono">{row.aiRuns}</td>
                <td className="admin-mono">{row.visitors}</td>
                <td className="admin-mono">{row.sessions}</td>
                <td className="admin-mono">{row.projects}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <div className="admin-grid">
        <section className="admin-panel">
          <h2>기능 채택 (활성 작가 대비)</h2>
          <table className="admin-table">
            <thead><tr><th>기능</th><th>사용자</th><th>채택률</th><th>횟수</th><th>작품</th></tr></thead>
            <tbody>
              {report.features.filter((row) => !row.name.startsWith("admin.")).map((row) => (
                <tr key={row.name}>
                  <td title={row.name}>{label(row.name)}</td>
                  <td className="admin-mono">{n(row.actors)}</td>
                  <td className="admin-mono">{pct(row.adoptionPct)}</td>
                  <td className="admin-mono">{n(row.events)}</td>
                  <td className="admin-mono">{n(row.projects)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="admin-panel">
          <h2>AI 기능별 사용</h2>
          <table className="admin-table">
            <thead><tr><th>작업</th><th>실행</th><th>사용자</th><th>폴백</th><th>비용</th><th>지연</th></tr></thead>
            <tbody>
              {report.ai.map((row) => (
                <tr key={row.task}>
                  <td>{row.task}</td><td className="admin-mono">{n(row.runs)}</td><td className="admin-mono">{n(row.users)}</td>
                  <td className="admin-mono">{n(row.fallbacks)}</td><td className="admin-mono">${row.costUsd}</td>
                  <td className="admin-mono">{row.avgLatencyMs ? `${(row.avgLatencyMs / 1000).toFixed(1)}s` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2>작성 분량 분포 ({report.days}일)</h2>
          <div className="admin-bars">
            {report.writing.buckets.map((bucket) => (
              <div className="admin-bar-row" key={bucket.label}>
                <span>{bucket.label}</span>
                <Bar value={bucket.writers} max={Math.max(1, report.writing.writers)} />
                <span className="admin-mono">{bucket.writers}명</span>
              </div>
            ))}
          </div>
          <p className="admin-muted">작가당 평균 {n(report.writing.averagePerWriter)}자 · 평균 작성일 {report.writing.averageWritingDays}일 · 삭제 {n(report.writing.totalRemoved)}자</p>
        </section>
      </div>

      <div className="admin-grid">
        <section className="admin-panel">
          <h2>유입 경로 (세션 기준)</h2>
          <table className="admin-table">
            <thead><tr><th>소스</th><th>캠페인</th><th>세션</th><th>방문자</th><th>로그인 전환</th></tr></thead>
            <tbody>
              {report.acquisition.sessions.map((row) => (
                <tr key={`${row.source}-${row.campaign}`}>
                  <td>{row.source}</td><td>{row.campaign || "—"}</td><td className="admin-mono">{n(row.sessions)}</td>
                  <td className="admin-mono">{n(row.visitors)}</td><td className="admin-mono">{n(row.signedInVisitors)} · {pct(row.conversionPct)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <h2>가입자 첫 유입</h2>
          <table className="admin-table">
            <thead><tr><th>소스</th><th>캠페인</th><th>가입자</th></tr></thead>
            <tbody>
              {report.acquisition.firstTouchSignups.map((row) => (
                <tr key={`${row.source}-${row.campaign}`}><td>{row.source}</td><td>{row.campaign || "—"}</td><td className="admin-mono">{n(row.users)}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="admin-panel">
          <h2>작가 페르소나 (설문 완료 {report.persona.completed} · 건너뜀 {report.persona.skipped})</h2>
          {Object.entries(report.persona.answers).map(([question, answers]) => {
            const top = Math.max(1, ...answers.map((answer) => answer.count));
            return (
              <div key={question} className="admin-bars">
                <strong>{questionLabel(question)}</strong>
                {answers.map((answer) => (
                  <div className="admin-bar-row" key={answer.value}>
                    <span>{answerLabel(question, answer.value)}</span>
                    <Bar value={answer.count} max={top} />
                    <span className="admin-mono">{answer.count}</span>
                  </div>
                ))}
              </div>
            );
          })}
          {Object.keys(report.persona.answers).length === 0 && <p className="admin-muted">아직 설문 응답이 없습니다.</p>}
        </section>
      </div>

      <div className="admin-grid">
        <section className="admin-panel">
          <h2>화면별 이용</h2>
          <table className="admin-table">
            <thead><tr><th>화면</th><th>조회</th><th>방문자</th><th>평균 체류</th></tr></thead>
            <tbody>
              {report.pages.map((row) => (
                <tr key={row.path}><td className="admin-mono">{row.path}</td><td className="admin-mono">{n(row.views)}</td><td className="admin-mono">{n(row.visitors)}</td><td className="admin-mono">{row.avgVisibleSeconds == null ? "—" : `${row.avgVisibleSeconds}s`}</td></tr>
              ))}
            </tbody>
          </table>
          <h2>많이 누른 버튼</h2>
          <table className="admin-table">
            <thead><tr><th>컨트롤</th><th>영역</th><th>화면</th><th>클릭</th><th>사람</th></tr></thead>
            <tbody>
              {report.clicks.map((row, index) => (
                <tr key={`${row.control}-${row.area}-${row.path}-${index}`}><td>{row.control}</td><td>{row.area || "—"}</td><td className="admin-mono">{row.path || "—"}</td><td className="admin-mono">{n(row.clicks)}</td><td className="admin-mono">{n(row.actors)}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="admin-panel">
          <h2>기기·브라우저</h2>
          {Object.entries(report.devices).map(([dimension, values]) => (
            <p key={dimension} className="admin-muted">
              <strong>{dimension}</strong> · {values.map((item) => `${item.value} ${item.count}`).join(" · ")}
            </p>
          ))}
          <h2>동의율</h2>
          <table className="admin-table">
            <thead><tr><th>항목</th><th>동의</th><th>응답</th><th>비율</th></tr></thead>
            <tbody>
              {report.consents.map((row) => <tr key={row.type}><td>{row.type}</td><td className="admin-mono">{n(row.granted)}</td><td className="admin-mono">{n(row.total)}</td><td className="admin-mono">{pct(row.pct)}</td></tr>)}
            </tbody>
          </table>
          <h2>화면 속도 (p75)</h2>
          <table className="admin-table">
            <thead><tr><th>지표</th><th>p75</th><th>좋음</th><th>표본</th></tr></thead>
            <tbody>
              {report.vitals.map((row) => <tr key={row.metric}><td>{row.metric}</td><td className="admin-mono">{row.p75 ?? "—"}</td><td className="admin-mono">{pct(row.goodPct)}</td><td className="admin-mono">{n(row.samples)}</td></tr>)}
            </tbody>
          </table>
        </section>
      </div>

      <section className="admin-panel">
        <h2>의견·NPS ({report.feedback.length})</h2>
        <table className="admin-table">
          <thead><tr><th>시각</th><th>종류</th><th>점수</th><th>내용</th><th>작성자</th><th>화면</th><th>상태</th></tr></thead>
          <tbody>
            {report.feedback.map((item) => (
              <tr key={item.id}>
                <td className="admin-mono">{item.at ? new Date(item.at).toLocaleString("ko-KR", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }) : "—"}</td>
                <td>{item.kind}</td>
                <td className="admin-mono">{item.score ?? "—"}</td>
                <td style={{ whiteSpace: "pre-wrap", maxWidth: 420 }}>{item.message || "—"}</td>
                <td>{item.author}{item.email && item.email !== item.author ? ` · ${item.email}` : ""}</td>
                <td className="admin-mono">{item.path || "—"}</td>
                <td>
                  <select value={item.status} onChange={(event) => void setFeedbackStatus(item.id, event.target.value)} aria-label="처리 상태">
                    <option value="new">새 의견</option><option value="triaged">확인함</option><option value="done">처리 완료</option>
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {report.feedback.length === 0 && <p className="admin-muted">아직 의견이 없습니다.</p>}
      </section>

      <div className="admin-grid">
        <section className="admin-panel">
          <h2>클라이언트 오류</h2>
          <table className="admin-table">
            <thead><tr><th>메시지</th><th>화면</th><th>건수</th><th>사람</th></tr></thead>
            <tbody>
              {report.errors.map((row, index) => <tr key={index}><td>{row.message}</td><td className="admin-mono">{row.path || "—"}</td><td className="admin-mono">{n(row.events)}</td><td className="admin-mono">{n(row.actors)}</td></tr>)}
            </tbody>
          </table>
          {report.errors.length === 0 && <p className="admin-muted">기록된 오류가 없습니다.</p>}
        </section>
        <section className="admin-panel">
          <h2>실패한 요청</h2>
          <table className="admin-table">
            <thead><tr><th>기능</th><th>상태</th><th>건수</th><th>사람</th></tr></thead>
            <tbody>
              {report.failures.map((row, index) => <tr key={index}><td>{label(row.name)}</td><td className="admin-mono">{row.status || "—"}</td><td className="admin-mono">{n(row.events)}</td><td className="admin-mono">{n(row.users)}</td></tr>)}
            </tbody>
          </table>
          {report.failures.length === 0 && <p className="admin-muted">실패한 요청이 없습니다.</p>}
        </section>
      </div>
    </>
  );
}
