"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AdminGrowth } from "./AdminGrowth";
import { AdminInspectPanel } from "./AdminInspectPanel";

type Tab = "home" | "growth" | "users" | "ai" | "activity" | "infra";

type Overview = {
  generatedAt: string;
  kpis: Array<{ id: string; label: string; value: string; detail: string; tone: string; href: string }>;
  alerts: Array<{ id: string; tone: string; message: string; href: string }>;
  usage24h: { totalCostUsd: number; runCount: number; fallbackRatePct: number; providers: Array<{ provider: string; model: string; runCount: number; totalCostUsd: number; averageLatencyMs: number | null }> };
  sparkline: Array<{ day: string; provider: string; totalCostUsd: number; runCount: number }>;
  topProjects: Array<{ projectId: string; totalCostUsd: number; runCount: number }>;
  recentActivity: Array<{ ts: string; type: string; source: string; actorLabel: string | null; projectId: string | null }>;
  policy: { costsAreEstimates: boolean };
};

type UsersPayload = { users: Array<{ id: string; email: string | null; displayName: string | null; lastLoginAt: string | null; projectCount: number; cost7dUsd: number; dormantDays: number }> };
type ProjectsPayload = { projects: Array<{ id: string; title: string; ownerName: string | null; memberCount: number; totalCostUsd: number; runCount: number; updatedAt: string | null; archivedAt: string | null }> };
type UsagePayload = { days: number; totalCostUsd: number; runCount: number; fallbackRatePct: number; rows: Array<{ provider: string; model: string; task: string; runCount: number; totalCostUsd: number; fallbackRunCount: number; averageLatencyMs: number | null }> };
type ModelsPayload = { keys: { deepseek: boolean; gemini: boolean; upstage: boolean }; studio: Array<{ task: string; chain: Array<{ model: string }> }>; agent: Array<{ task: string; chain: Array<{ model: string }> }>; flags: { rolloutStage: string; sourceLifecycleV2: boolean; recoveryDraft: boolean; costCapUsd: number | null } };
type ActivityPayload = { events: Array<{ ts: string; type: string; source: string; actorLabel: string | null; actorUserId: string | null; projectId: string | null; meta: Record<string, unknown> }> };
type HealthPayload = { health: { authMode: string }; ready: { status: string; checks: Array<{ id: string; status: string; message: string }> }; ledgerKind: string; backup: { status: string; ageHours: number | null; dir: string }; flags: { rolloutStage: string } };

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "home", label: "관제탑" },
  { id: "growth", label: "성장 지표" },
  { id: "users", label: "사용자·작품" },
  { id: "ai", label: "AI 운영" },
  { id: "activity", label: "활동 로그" },
  { id: "infra", label: "인프라" },
];

async function loadJson<T>(path: string): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  const response = await fetch(path, { credentials: "include" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    return { ok: false, status: response.status, error: String((data as { reason?: string; error?: string }).reason || (data as { error?: string }).error || "요청 실패") };
  }
  return { ok: true, data: data as T };
}

function formatTime(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("ko-KR", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(date);
}

function money(value: number) {
  if (value >= 1) return `$${value.toFixed(2)}`;
  if (value <= 0) return "$0";
  return `$${value.toFixed(4)}`;
}

export function AdminConsole() {
  const [tab, setTab] = useState<Tab>("home");
  const [forbidden, setForbidden] = useState<string | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [users, setUsers] = useState<UsersPayload | null>(null);
  const [projects, setProjects] = useState<ProjectsPayload | null>(null);
  const [usage, setUsage] = useState<UsagePayload | null>(null);
  const [models, setModels] = useState<ModelsPayload | null>(null);
  const [activity, setActivity] = useState<ActivityPayload | null>(null);
  const [health, setHealth] = useState<HealthPayload | null>(null);
  const [userFilter, setUserFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [inspectUserId, setInspectUserId] = useState<string | null>(null);
  const [inspectProjectId, setInspectProjectId] = useState<string | null>(null);

  const fetchOverview = useCallback(async () => {
    try {
      const result = await loadJson<Overview>("/api/admin/overview");
      if (!result.ok) {
        setForbidden(
          result.status === 401
            ? "세션 로그인이 필요합니다."
            : result.error || "플랫폼 운영자 권한이 없습니다.",
        );
        return;
      }
      setForbidden(null);
      setOverview(result.data);
    } catch {
      setForbidden("운영 콘솔을 불러오지 못했습니다.");
    }
  }, []);

  useEffect(() => {
    void fetchOverview();
  }, [fetchOverview]);

  useEffect(() => {
    if (forbidden) return;
    if (tab === "users" && (!users || !projects)) {
      setBusy(true);
      void Promise.all([
        loadJson<UsersPayload>("/api/admin/users"),
        loadJson<ProjectsPayload>("/api/admin/projects"),
      ]).then(([userResult, projectResult]) => {
        if (userResult.ok) setUsers(userResult.data);
        if (projectResult.ok) setProjects(projectResult.data);
        setBusy(false);
      });
    }
    if (tab === "ai" && (!usage || !models)) {
      setBusy(true);
      void Promise.all([
        loadJson<UsagePayload>("/api/admin/usage?days=7"),
        loadJson<ModelsPayload>("/api/admin/models"),
      ]).then(([usageResult, modelResult]) => {
        if (usageResult.ok) setUsage(usageResult.data);
        if (modelResult.ok) setModels(modelResult.data);
        setBusy(false);
      });
    }
    if (tab === "activity" && !activity) {
      setBusy(true);
      void loadJson<ActivityPayload>("/api/admin/activity?limit=80").then((result) => {
        if (result.ok) setActivity(result.data);
        setBusy(false);
      });
    }
    if (tab === "infra" && !health) {
      setBusy(true);
      void loadJson<HealthPayload>("/api/admin/health").then((result) => {
        if (result.ok) setHealth(result.data);
        setBusy(false);
      });
    }
  }, [tab, forbidden, users, projects, usage, models, activity, health]);

  const maxDayCost = useMemo(() => {
    const byDay = new Map<string, number>();
    for (const row of overview?.sparkline ?? []) {
      byDay.set(row.day, (byDay.get(row.day) ?? 0) + row.totalCostUsd);
    }
    return Math.max(0.0001, ...byDay.values());
  }, [overview]);

  if (forbidden) {
    return (
      <div className="admin-error">
        <h1>운영 콘솔</h1>
        <p className="admin-muted">{forbidden}</p>
        <p className="admin-muted">세션으로 로그인한 플랫폼 운영자만 볼 수 있습니다.</p>
      </div>
    );
  }

  if (!overview) {
    return (
      <div className="admin-error">
        <h1>운영 콘솔</h1>
        <p className="admin-muted">불러오는 중…</p>
      </div>
    );
  }

  return (
    <>
      <header className="admin-top">
        <div className="admin-brand">
          <strong>Atlas Ops</strong>
          <span>플랫폼 운영 콘솔 · 비용은 추정치</span>
        </div>
        <nav className="admin-nav" aria-label="운영 콘솔">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-current={tab === item.id ? "page" : undefined}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </header>
      <main className="admin-main">
        {tab === "home" && overview && (
          <>
            <section className="admin-kpis" aria-label="핵심 지표">
              {overview.kpis.map((kpi) => (
                <button
                  key={kpi.id}
                  type="button"
                  className={`admin-kpi ${kpi.tone}`}
                  onClick={() => {
                    const next = kpi.href.replace("#", "") as Tab;
                    if (TABS.some((item) => item.id === next)) setTab(next);
                  }}
                >
                  <span className="k">{kpi.label}</span>
                  <span className="v">{kpi.value}</span>
                  <span className="d">{kpi.detail}</span>
                </button>
              ))}
            </section>
            <section className="admin-alerts">
              {overview.alerts.length === 0 ? (
                <p>이상 없음. 지금은 홈만 보고 닫아도 됩니다.</p>
              ) : (
                <ul>
                  {overview.alerts.map((alert) => (
                    <li key={alert.id}>{alert.message}</li>
                  ))}
                </ul>
              )}
            </section>
            <div className="admin-grid">
              <section className="admin-panel">
                <h2>14일 비용 · provider</h2>
                <div className="admin-bars">
                  {Array.from(new Set(overview.sparkline.map((row) => row.day))).slice(-14).map((day) => {
                    const total = overview.sparkline.filter((row) => row.day === day).reduce((sum, row) => sum + row.totalCostUsd, 0);
                    return (
                      <div className="admin-bar-row" key={day}>
                        <span className="admin-mono">{day.slice(5)}</span>
                        <div className="admin-bar"><i style={{ width: `${Math.max(4, (total / maxDayCost) * 100)}%` }} /></div>
                        <span className="admin-mono">{money(total)}</span>
                      </div>
                    );
                  })}
                  {overview.sparkline.length === 0 && <p className="admin-muted">아직 사용량 원장 기록이 없습니다. 스튜디오 AI 호출이 쌓이면 여기에 나타납니다.</p>}
                </div>
              </section>
              <section className="admin-panel">
                <h2>모델 헬스 24h</h2>
                <table className="admin-table">
                  <thead><tr><th>모델</th><th>횟수</th><th>비용</th><th>지연</th></tr></thead>
                  <tbody>
                    {overview.usage24h.providers.map((row) => (
                      <tr key={`${row.provider}-${row.model}`}>
                        <td>{row.provider}/{row.model}</td>
                        <td className="admin-mono">{row.runCount}</td>
                        <td className="admin-mono">{money(row.totalCostUsd)}</td>
                        <td className="admin-mono">{row.averageLatencyMs ? `${row.averageLatencyMs}ms` : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            </div>
            <section className="admin-panel">
              <h2>최근 활동</h2>
              <table className="admin-table">
                <thead><tr><th>시각</th><th>유형</th><th>행위자</th><th>작품</th></tr></thead>
                <tbody>
                  {overview.recentActivity.map((event, index) => (
                    <tr key={`${event.ts}-${index}`}>
                      <td className="admin-mono">{formatTime(event.ts)}</td>
                      <td>{event.type}</td>
                      <td>{event.actorLabel || "—"}</td>
                      <td className="admin-mono">{event.projectId || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {overview.recentActivity.length === 0 && <p className="admin-muted">아직 플랫폼 이벤트가 없습니다.</p>}
            </section>
            <section className="admin-panel">
              <h2>비용 Top 5</h2>
              <table className="admin-table">
                <thead><tr><th>작품</th><th>7일 비용</th><th>실행</th></tr></thead>
                <tbody>
                  {overview.topProjects.map((row) => (
                    <tr key={row.projectId} className="admin-row" onClick={() => { setTab("users"); setInspectProjectId(row.projectId); setInspectUserId(null); }}>
                      <td className="admin-mono">{row.projectId}</td>
                      <td className="admin-mono">{money(row.totalCostUsd)}</td>
                      <td className="admin-mono">{row.runCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </>
        )}

        {tab === "growth" && <AdminGrowth />}

        {tab === "users" && (
          <>
            {(inspectUserId || inspectProjectId) && (
              <AdminInspectPanel
                userId={inspectUserId}
                projectId={inspectProjectId}
                onOpenProject={(projectId) => { setInspectProjectId(projectId); }}
                onClose={() => { setInspectUserId(null); setInspectProjectId(null); }}
              />
            )}
            <div className="admin-filters">
              <button type="button" onClick={() => setUserFilter("")}>전체</button>
              <button type="button" onClick={() => { setUserFilter("dormant"); void loadJson<UsersPayload>("/api/admin/users?filter=dormant").then((result) => result.ok && setUsers(result.data)); }}>30일 휴면</button>
              <button type="button" onClick={() => { setUserFilter("new"); void loadJson<UsersPayload>("/api/admin/users?filter=new").then((result) => result.ok && setUsers(result.data)); }}>이번 주 신규</button>
              <button type="button" onClick={() => { setUserFilter("high-cost"); void loadJson<UsersPayload>("/api/admin/users?filter=high-cost").then((result) => result.ok && setUsers(result.data)); }}>고비용</button>
            </div>
            <section className="admin-panel">
              <h2>사용자 {userFilter && `· ${userFilter}`}</h2>
              <table className="admin-table">
                <thead><tr><th>이름</th><th>이메일</th><th>최근 로그인</th><th>작품</th><th>7일 비용</th></tr></thead>
                <tbody>
                  {(users?.users ?? []).map((user) => (
                    <tr key={user.id} className="admin-row" onClick={() => { setInspectUserId(user.id); setInspectProjectId(null); }}>
                      <td>{user.displayName || user.id.slice(0, 8)}</td>
                      <td className="admin-mono">{user.email || "—"}</td>
                      <td className="admin-mono">{formatTime(user.lastLoginAt)}</td>
                      <td className="admin-mono">{user.projectCount}</td>
                      <td className="admin-mono">{money(user.cost7dUsd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            <section className="admin-panel">
              <h2>작품</h2>
              <table className="admin-table">
                <thead><tr><th>제목</th><th>소유</th><th>멤버</th><th>비용</th><th>갱신</th></tr></thead>
                <tbody>
                  {(projects?.projects ?? []).map((project) => (
                    <tr key={project.id} className="admin-row" onClick={() => { setInspectProjectId(project.id); setInspectUserId(null); }}>
                      <td>{project.title}{project.archivedAt ? " (보관)" : ""}</td>
                      <td>{project.ownerName || "—"}</td>
                      <td className="admin-mono">{project.memberCount}</td>
                      <td className="admin-mono">{money(project.totalCostUsd)}</td>
                      <td className="admin-mono">{formatTime(project.updatedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </>
        )}

        {tab === "ai" && (
          <>
            <section className="admin-panel">
              <h2>7일 사용량 · 추정치</h2>
              {usage && (
                <p className="admin-muted">
                  {usage.runCount}회 · {money(usage.totalCostUsd)} · 폴백 {usage.fallbackRatePct}%
                </p>
              )}
              <table className="admin-table">
                <thead><tr><th>작업</th><th>모델</th><th>횟수</th><th>비용</th><th>폴백</th><th>지연</th></tr></thead>
                <tbody>
                  {(usage?.rows ?? []).map((row, index) => (
                    <tr key={`${row.task}-${row.model}-${index}`}>
                      <td>{row.task}</td>
                      <td>{row.provider}/{row.model}</td>
                      <td className="admin-mono">{row.runCount}</td>
                      <td className="admin-mono">{money(row.totalCostUsd)}</td>
                      <td className="admin-mono">{row.fallbackRunCount}</td>
                      <td className="admin-mono">{row.averageLatencyMs ? `${row.averageLatencyMs}ms` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            <section className="admin-panel">
              <h2>모델 라우팅 (읽기 전용)</h2>
              {models && (
                <>
                  <p className="admin-muted">
                    키 DeepSeek {models.keys.deepseek ? "설정됨" : "없음"} · Gemini {models.keys.gemini ? "설정됨" : "없음"} · Solar {models.keys.upstage ? "설정됨" : "없음"} · cap {models.flags.costCapUsd ?? "미설정"} · 롤아웃 {models.flags.rolloutStage}
                  </p>
                  {models.studio.map((route) => (
                    <ol className="admin-chain" key={route.task}>
                      <strong>{route.task}</strong>
                      {route.chain.map((step) => <li key={step.model}>{step.model}</li>)}
                    </ol>
                  ))}
                </>
              )}
            </section>
          </>
        )}

        {tab === "activity" && (
          <section className="admin-panel">
            <h2>통합 활동 로그</h2>
            <p className="admin-muted">원문은 활동 로그에 남기지 않습니다. 작품 상세에서 원고와 프롬프트를 봅니다.</p>
            <table className="admin-table">
              <thead><tr><th>시각</th><th>소스</th><th>유형</th><th>행위자</th><th>작품</th></tr></thead>
              <tbody>
                {(activity?.events ?? []).map((event, index) => (
                  <tr key={`${event.ts}-${index}`}>
                    <td className="admin-mono">{formatTime(event.ts)}</td>
                    <td>{event.source}</td>
                    <td>{event.type}</td>
                    <td>{event.actorLabel || event.actorUserId || "—"}</td>
                    <td className="admin-mono">{event.projectId || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {tab === "infra" && health && (
          <section className="admin-panel">
            <h2>인프라</h2>
            <p className="admin-muted">auth {health.health.authMode} · ledger {health.ledgerKind} · 롤아웃 {health.flags.rolloutStage} · 백업 {health.backup.status} {health.backup.ageHours ?? ""}</p>
            {health.ready.checks.map((check) => (
              <div className="admin-check" key={check.id}>
                <span>{check.id} · {check.status}</span>
                <span className="admin-muted">{check.message}</span>
              </div>
            ))}
          </section>
        )}

        {busy && <p className="admin-muted">불러오는 중…</p>}
      </main>
    </>
  );
}
