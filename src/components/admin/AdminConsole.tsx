"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AdminGrowth } from "./AdminGrowth";
import { AdminProjectDetail } from "./AdminProjectDetail";
import { count, formatDateTime, initial, loadJson, money, relativeTime } from "./admin-format";

type View = "dashboard" | "users" | "projects" | "ai" | "activity" | "growth" | "infra";
type Route = { view: View; id?: string };

type Kpi = { id: string; label: string; value: string; detail: string; tone: string; href: string };
type Overview = {
  generatedAt: string;
  kpis: Kpi[];
  alerts: Array<{ id: string; tone: string; message: string; href: string }>;
  usage24h: { totalCostUsd: number; runCount: number; fallbackRatePct: number; providers: Array<{ provider: string; model: string; runCount: number; totalCostUsd: number; averageLatencyMs: number | null }> };
  sparkline: Array<{ day: string; provider: string; totalCostUsd: number; runCount: number }>;
  topProjects: Array<{ projectId: string; totalCostUsd: number; runCount: number }>;
  recentActivity: ActivityEvent[];
};
type ActivityEvent = { ts: string; type: string; source: string; actorLabel: string | null; actorEmail?: string | null; actorUserId?: string | null; projectId: string | null; meta?: Record<string, unknown> };
type UserRow = { id: string; email: string | null; displayName: string | null; provider: string | null; createdAt: string | null; lastLoginAt: string | null; projectCount: number; cost7dUsd: number; dormantDays: number };
type ProjectRow = { id: string; title: string; ownerName: string | null; ownerEmail: string | null; memberCount: number; totalCostUsd: number; runCount: number; updatedAt: string | null; createdAt: string | null; archivedAt: string | null; lastRunAt: string | null };
type UsagePayload = { days: number; totalCostUsd: number; runCount: number; fallbackRatePct: number; failedAttemptCount: number; rows: Array<{ provider: string; model: string; task: string; runCount: number; totalCostUsd: number; fallbackRunCount: number; averageLatencyMs: number | null }> };
type ModelsPayload = { keys: Record<string, boolean>; studio: Array<{ task: string; chain: Array<{ model: string }> }>; flags: { rolloutStage: string; costCapUsd: number | null } };
type HealthPayload = { health: { authMode: string }; ready: { status: string; checks: Array<{ id: string; status: string; message: string }> }; ledgerKind: string; backup: { status: string; ageHours: number | null; dir: string }; flags: { rolloutStage: string } };
type UserDetail = { user: { id: string; email: string | null; displayName: string | null; provider: string | null; createdAt: string | null; lastLoginAt: string | null }; projects: Array<{ id: string; title: string; role: string; updatedAt: string | null; archivedAt: string | null }> };

const NAV: Array<{ view: View; label: string; icon: string }> = [
  { view: "dashboard", label: "대시보드", icon: "▦" },
  { view: "users", label: "사용자", icon: "◉" },
  { view: "projects", label: "작품", icon: "▤" },
  { view: "ai", label: "AI 사용량", icon: "✦" },
  { view: "activity", label: "전체 활동", icon: "≋" },
  { view: "growth", label: "성장 지표", icon: "↗" },
  { view: "infra", label: "서버 상태", icon: "◎" },
];

const TITLES: Record<View, { title: string; sub: string }> = {
  dashboard: { title: "대시보드", sub: "오늘 서비스 상태를 한눈에 봅니다." },
  users: { title: "사용자", sub: "가입한 작가와 최근 접속, 작품, 비용입니다." },
  projects: { title: "작품", sub: "작품을 누르면 원고와 활동 로그를 볼 수 있습니다." },
  ai: { title: "AI 사용량", sub: "최근 7일 모델 호출과 비용(추정치)입니다." },
  activity: { title: "전체 활동", sub: "모든 작품의 최근 기록입니다." },
  growth: { title: "성장 지표", sub: "가입·활성·리텐션·기능 사용 지표입니다." },
  infra: { title: "서버 상태", sub: "배포 준비 상태, 백업, 저장소 점검 결과입니다." },
};

const EVENT_LABELS: Record<string, string> = {
  "auth.login": "로그인",
  "auth.signup": "가입",
  "llm.run": "AI 호출",
  "project.created": "작품 만들기",
  "admin.project_view": "관리자 작품 열람",
  "admin.llm_view": "관리자 AI 기록 열람",
  "canon.approve": "설정 승인",
  "canon.reject": "설정 거절",
};

function parseRoute(hash: string): Route {
  const [view, id] = hash.replace(/^#\/?/, "").split("/");
  if (NAV.some((item) => item.view === view)) return { view: view as View, id: id ? decodeURIComponent(id) : undefined };
  return { view: "dashboard" };
}

function routeHash(route: Route) {
  return `#/${route.view}${route.id ? `/${encodeURIComponent(route.id)}` : ""}`;
}

function toneLabel(tone: string) {
  return tone === "danger" ? "문제" : tone === "warn" ? "주의" : tone === "idle" ? "미연결" : "정상";
}

export function AdminConsole({ adminEmail, adminName }: { adminEmail?: string | null; adminName?: string | null }) {
  const [route, setRoute] = useState<Route>({ view: "dashboard" });
  const [overview, setOverview] = useState<Overview | null>(null);
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [projects, setProjects] = useState<ProjectRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshedAt, setRefreshedAt] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    const sync = () => setRoute(parseRoute(window.location.hash));
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);

  const go = useCallback((next: Route) => {
    const hash = routeHash(next);
    if (window.location.hash !== hash) window.location.hash = hash;
    else setRoute(next);
    window.scrollTo({ top: 0 });
  }, []);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    const [overviewResult, userResult, projectResult] = await Promise.all([
      loadJson<Overview>("/api/admin/overview"),
      loadJson<{ users: UserRow[] }>("/api/admin/users?limit=200"),
      loadJson<{ projects: ProjectRow[] }>("/api/admin/projects?limit=200"),
    ]);
    setRefreshing(false);
    if (!overviewResult.ok) {
      setError(overviewResult.status === 401 ? "로그인이 끝났습니다. 다시 로그인해 주세요." : overviewResult.error);
      return;
    }
    setError(null);
    setOverview(overviewResult.data);
    if (userResult.ok) setUsers(userResult.data.users);
    if (projectResult.ok) setProjects(projectResult.data.projects);
    setRefreshedAt(new Date().toISOString());
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const projectTitles = useMemo(() => new Map((projects ?? []).map((project) => [project.id, project.title || "제목 없음"])), [projects]);

  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST", credentials: "include" }).catch(() => undefined);
    window.location.href = "/";
  };

  const header = route.view === "projects" && route.id
    ? { title: "작품 상세", sub: "원고·설정·활동 로그 (읽기 전용)" }
    : route.view === "users" && route.id
      ? { title: "사용자 상세", sub: "가입 정보와 참여한 작품입니다." }
      : TITLES[route.view];

  return (
    <div className="ad-app">
      <aside className="ad-side">
        <div className="ad-logo">
          <span className="ad-logo-mark">A</span>
          <span>
            <strong>Atlas 관리자</strong>
            <small>운영 콘솔</small>
          </span>
        </div>
        <nav className="ad-nav" aria-label="관리자 메뉴">
          {NAV.map((item) => (
            <a
              key={item.view}
              href={routeHash({ view: item.view })}
              aria-current={route.view === item.view ? "page" : undefined}
              onClick={(event) => { event.preventDefault(); go({ view: item.view }); }}
            >
              <span className="ad-nav-icon" aria-hidden>{item.icon}</span>
              {item.label}
              {item.view === "users" && users && <span className="ad-nav-count">{count(users.length)}</span>}
              {item.view === "projects" && projects && <span className="ad-nav-count">{count(projects.length)}</span>}
            </a>
          ))}
        </nav>
        <div className="ad-me">
          <span className="ad-avatar">{initial(adminName, adminEmail)}</span>
          <span className="ad-person-text">
            <strong>{adminName || "관리자"}</strong>
            <small>{adminEmail}</small>
          </span>
          <button type="button" className="ad-logout" onClick={() => void logout()}>로그아웃</button>
        </div>
      </aside>

      <div className="ad-content">
        <header className="ad-topbar">
          <div>
            <h1>{header.title}</h1>
            <p>{header.sub}</p>
          </div>
          <div className="ad-topbar-actions">
            {refreshedAt && <span className="ad-muted">갱신 {relativeTime(refreshedAt)}</span>}
            <button type="button" className="admin-btn" onClick={() => void refresh()} disabled={refreshing}>{refreshing ? "새로고침 중…" : "새로고침"}</button>
          </div>
        </header>

        <main className="ad-main">
          {error && <div className="ad-banner danger">{error} <a href="/api/auth/oidc/start?next=%2Fadmin">다시 로그인</a></div>}
          {!overview && !error && <div className="ad-card"><p className="ad-empty">불러오는 중…</p></div>}
          {overview && route.view === "dashboard" && (
            <Dashboard overview={overview} users={users} projects={projects} projectTitles={projectTitles} go={go} />
          )}
          {overview && route.view === "users" && !route.id && <UsersView users={users} go={go} />}
          {overview && route.view === "users" && route.id && <UserDetailView userId={route.id} go={go} />}
          {overview && route.view === "projects" && !route.id && <ProjectsView projects={projects} go={go} />}
          {overview && route.view === "projects" && route.id && (
            <AdminProjectDetail
              projectId={route.id}
              onBack={() => go({ view: "projects" })}
              onOpenUser={(userId) => go({ view: "users", id: userId })}
            />
          )}
          {overview && route.view === "ai" && <AiView />}
          {overview && route.view === "activity" && <ActivityView projectTitles={projectTitles} go={go} />}
          {overview && route.view === "growth" && <div className="ad-legacy"><AdminGrowth /></div>}
          {overview && route.view === "infra" && <InfraView />}
        </main>
      </div>
    </div>
  );
}

function Dashboard({ overview, users, projects, projectTitles, go }: {
  overview: Overview;
  users: UserRow[] | null;
  projects: ProjectRow[] | null;
  projectTitles: Map<string, string>;
  go: (route: Route) => void;
}) {
  const days = useMemo(() => {
    const byDay = new Map<string, { cost: number; runs: number }>();
    for (const row of overview.sparkline) {
      const current = byDay.get(row.day) ?? { cost: 0, runs: 0 };
      current.cost += row.totalCostUsd;
      current.runs += row.runCount;
      byDay.set(row.day, current);
    }
    // Always show 14 calendar days so a quiet day reads as zero, not as a missing bar.
    const result: Array<[string, { cost: number; runs: number }]> = [];
    for (let offset = 13; offset >= 0; offset -= 1) {
      const day = new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);
      result.push([day, byDay.get(day) ?? { cost: 0, runs: 0 }]);
    }
    return result;
  }, [overview.sparkline]);
  const maxCost = Math.max(0.0001, ...days.map(([, value]) => value.cost));
  const recentUsers = (users ?? []).slice(0, 6);
  const recentProjects = (projects ?? []).filter((project) => !project.archivedAt).slice(0, 6);

  return (
    <div className="ad-stack-lg">
      {overview.alerts.length === 0 ? (
        <div className="ad-banner ok"><span className="ad-dot ok" /> 이상 없음 — 지금 확인할 문제가 없습니다.</div>
      ) : (
        <div className="ad-banner warn">
          <strong>확인이 필요한 항목 {overview.alerts.length}개</strong>
          <ul>
            {overview.alerts.map((alert) => <li key={alert.id} className={`tone-${alert.tone}`}>{alert.message}</li>)}
          </ul>
        </div>
      )}

      <section className="ad-kpi-grid" aria-label="핵심 지표">
        {overview.kpis.map((kpi) => (
          <button
            key={kpi.id}
            type="button"
            className={`ad-kpi tone-${kpi.tone}`}
            onClick={() => {
              const target = kpi.href.replace("#", "");
              go({ view: target === "users" ? (kpi.id === "projects" ? "projects" : "users") : target === "ai" ? "ai" : "infra" });
            }}
          >
            <span className="ad-kpi-head">
              <span>{kpi.label}</span>
              <span className={`ad-pill tone-${kpi.tone}`}>{toneLabel(kpi.tone)}</span>
            </span>
            <span className="ad-kpi-value">{kpi.value}</span>
            <span className="ad-kpi-detail">{kpi.detail}</span>
          </button>
        ))}
      </section>

      <div className="ad-grid-2">
        <section className="ad-card">
          <header className="ad-card-head">
            <h2>최근 14일 AI 비용</h2>
            <span className="ad-muted">24시간 {money(overview.usage24h.totalCostUsd)} · {count(overview.usage24h.runCount)}회</span>
          </header>
          {days.length === 0 ? <p className="ad-empty">아직 AI 사용 기록이 없습니다.</p> : (
            <div className="ad-chart" role="img" aria-label="일별 AI 비용 막대 그래프">
              {days.map(([day, value]) => (
                <div key={day} className="ad-chart-col" title={`${day} · ${money(value.cost)} · ${value.runs}회`}>
                  <span className="ad-chart-bar"><i style={{ height: `${Math.max(3, (value.cost / maxCost) * 100)}%` }} /></span>
                  <span className="ad-chart-label">{day.slice(5).replace("-", "/")}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="ad-card">
          <header className="ad-card-head"><h2>모델별 24시간</h2></header>
          {overview.usage24h.providers.length === 0 ? <p className="ad-empty">최근 24시간 호출이 없습니다.</p> : (
            <ul className="ad-list">
              {overview.usage24h.providers.map((row) => (
                <li key={`${row.provider}-${row.model}`}>
                  <span className="ad-list-main"><strong>{row.model}</strong><small>{row.provider}</small></span>
                  <span className="ad-list-side">
                    <strong>{count(row.runCount)}회 · {money(row.totalCostUsd)}</strong>
                    <small>평균 {row.averageLatencyMs ? `${(row.averageLatencyMs / 1000).toFixed(1)}초` : "—"}</small>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="ad-grid-2">
        <section className="ad-card">
          <header className="ad-card-head">
            <h2>최근 접속한 사용자</h2>
            <button type="button" className="ad-link" onClick={() => go({ view: "users" })}>전체 보기 →</button>
          </header>
          <ul className="ad-list">
            {recentUsers.map((user) => (
              <li key={user.id} className="ad-clickable" onClick={() => go({ view: "users", id: user.id })}>
                <span className="ad-avatar">{initial(user.displayName, user.email)}</span>
                <span className="ad-list-main"><strong>{user.email || "이메일 없음"}</strong><small>{user.displayName || "이름 없음"} · 작품 {user.projectCount}개</small></span>
                <span className="ad-list-side"><small>{relativeTime(user.lastLoginAt)}</small></span>
              </li>
            ))}
            {recentUsers.length === 0 && <li className="ad-empty">사용자가 없습니다.</li>}
          </ul>
        </section>
        <section className="ad-card">
          <header className="ad-card-head">
            <h2>최근 작업한 작품</h2>
            <button type="button" className="ad-link" onClick={() => go({ view: "projects" })}>전체 보기 →</button>
          </header>
          <ul className="ad-list">
            {recentProjects.map((project) => (
              <li key={project.id} className="ad-clickable" onClick={() => go({ view: "projects", id: project.id })}>
                <span className="ad-list-main"><strong>{project.title || "제목 없음"}</strong><small>{project.ownerEmail || project.ownerName || "소유자 없음"}</small></span>
                <span className="ad-list-side"><strong>{money(project.totalCostUsd)}</strong><small>{relativeTime(project.updatedAt)}</small></span>
              </li>
            ))}
            {recentProjects.length === 0 && <li className="ad-empty">작품이 없습니다.</li>}
          </ul>
        </section>
      </div>

      <div className="ad-grid-2 wide-left">
        <section className="ad-card">
          <header className="ad-card-head">
            <h2>최근 활동</h2>
            <button type="button" className="ad-link" onClick={() => go({ view: "activity" })}>전체 보기 →</button>
          </header>
          <ActivityTable events={overview.recentActivity.filter((event) => !event.type.startsWith("admin.")).slice(0, 12)} projectTitles={projectTitles} go={go} compact />
        </section>
        <section className="ad-card">
          <header className="ad-card-head"><h2>7일 비용 많이 쓴 작품</h2></header>
          <ol className="ad-rank">
            {overview.topProjects.map((row, index) => (
              <li key={row.projectId} className="ad-clickable" onClick={() => go({ view: "projects", id: row.projectId })}>
                <span className="ad-rank-no">{index + 1}</span>
                <span className="ad-list-main"><strong>{projectTitles.get(row.projectId) ?? row.projectId}</strong><small>{count(row.runCount)}회 호출</small></span>
                <strong>{money(row.totalCostUsd)}</strong>
              </li>
            ))}
            {overview.topProjects.length === 0 && <li className="ad-empty">최근 7일 기록이 없습니다.</li>}
          </ol>
        </section>
      </div>
    </div>
  );
}

function ActivityTable({ events, projectTitles, go, compact = false }: { events: ActivityEvent[]; projectTitles: Map<string, string>; go: (route: Route) => void; compact?: boolean }) {
  if (events.length === 0) return <p className="ad-empty">아직 기록이 없습니다.</p>;
  return (
    <div className="ad-table-wrap">
      <table className="ad-table">
        <thead><tr><th>시각</th><th>동작</th><th>사람</th><th>작품</th>{!compact && <th>출처</th>}</tr></thead>
        <tbody>
          {events.map((event, index) => (
            <tr
              key={`${event.ts}-${index}`}
              className={event.projectId && projectTitles.has(event.projectId) ? "ad-clickable" : undefined}
              onClick={() => { if (event.projectId && projectTitles.has(event.projectId)) go({ view: "projects", id: event.projectId }); }}
            >
              <td className="ad-nowrap" title={new Date(event.ts).toLocaleString("ko-KR")}>{relativeTime(event.ts)}</td>
              <td>{EVENT_LABELS[event.type] ?? event.type}</td>
              <td className="ad-nowrap">{event.actorEmail || event.actorLabel || "—"}</td>
              <td>{event.projectId ? (projectTitles.get(event.projectId) ?? <span className="ad-muted">{event.projectId}</span>) : "—"}</td>
              {!compact && <td className="ad-muted">{event.source}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const USER_FILTERS = [
  { id: "all", label: "전체" },
  { id: "new", label: "이번 주 가입" },
  { id: "active", label: "7일 내 접속" },
  { id: "dormant", label: "30일 이상 미접속" },
  { id: "cost", label: "비용 높은 순" },
] as const;

function UsersView({ users, go }: { users: UserRow[] | null; go: (route: Route) => void }) {
  const [filter, setFilter] = useState<(typeof USER_FILTERS)[number]["id"]>("all");
  const [query, setQuery] = useState("");
  const rows = useMemo(() => {
    const now = Date.now();
    let list = users ?? [];
    if (filter === "new") list = list.filter((user) => user.createdAt && now - new Date(user.createdAt).getTime() < 7 * 86_400_000);
    if (filter === "active") list = list.filter((user) => user.dormantDays < 7);
    if (filter === "dormant") list = list.filter((user) => user.dormantDays >= 30);
    if (filter === "cost") list = list.toSorted((left, right) => right.cost7dUsd - left.cost7dUsd);
    const needle = query.trim().toLowerCase();
    if (needle) list = list.filter((user) => [user.email, user.displayName, user.id].some((value) => value?.toLowerCase().includes(needle)));
    return list;
  }, [users, filter, query]);

  return (
    <section className="ad-card">
      <div className="ad-toolbar">
        <div className="ad-chips">
          {USER_FILTERS.map((item) => (
            <button key={item.id} type="button" className="ad-chip" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>{item.label}</button>
          ))}
        </div>
        <input className="ad-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="이메일·이름으로 찾기" aria-label="사용자 검색" />
      </div>
      {!users ? <p className="ad-empty">불러오는 중…</p> : (
        <div className="ad-table-wrap">
          <table className="ad-table">
            <thead><tr><th>사용자</th><th>로그인 방식</th><th>가입</th><th>최근 접속</th><th className="num">작품</th><th className="num">7일 비용</th></tr></thead>
            <tbody>
              {rows.map((user) => (
                <tr key={user.id} className="ad-clickable" onClick={() => go({ view: "users", id: user.id })}>
                  <td>
                    <span className="ad-person-cell">
                      <span className="ad-avatar">{initial(user.displayName, user.email)}</span>
                      <span className="ad-person-text"><strong>{user.email || "이메일 없음"}</strong><small>{user.displayName || "이름 없음"}</small></span>
                    </span>
                  </td>
                  <td>{user.provider === "google" ? "Google" : user.provider || "—"}</td>
                  <td className="ad-nowrap">{formatDateTime(user.createdAt)}</td>
                  <td className="ad-nowrap"><span className={`ad-dot ${user.dormantDays < 1 ? "ok" : user.dormantDays < 30 ? "idle" : "warn"}`} /> {relativeTime(user.lastLoginAt)}</td>
                  <td className="num">{count(user.projectCount)}</td>
                  <td className="num">{money(user.cost7dUsd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && <p className="ad-empty">조건에 맞는 사용자가 없습니다.</p>}
        </div>
      )}
    </section>
  );
}

function UserDetailView({ userId, go }: { userId: string; go: (route: Route) => void }) {
  const [detail, setDetail] = useState<UserDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setDetail(null);
    void loadJson<UserDetail>(`/api/admin/users/${encodeURIComponent(userId)}`).then((result) => {
      if (result.ok) setDetail(result.data);
      else setError(result.status === 404 ? "사용자를 찾을 수 없습니다." : result.error);
    });
  }, [userId]);
  return (
    <div className="ad-page">
      <button type="button" className="ad-back" onClick={() => go({ view: "users" })}>← 사용자 목록</button>
      {error && <div className="ad-card"><p className="ad-empty">{error}</p></div>}
      {!detail && !error && <div className="ad-card"><p className="ad-empty">불러오는 중…</p></div>}
      {detail && (
        <>
          <header className="ad-hero">
            <div className="ad-hero-main ad-person-cell">
              <span className="ad-avatar lg">{initial(detail.user.displayName, detail.user.email)}</span>
              <span>
                <h1>{detail.user.email || "이메일 없음"}</h1>
                <p className="ad-hero-sub">{detail.user.displayName || "이름 없음"} · {detail.user.provider === "google" ? "Google 로그인" : detail.user.provider || "—"}</p>
                <p className="ad-hero-meta">가입 {formatDateTime(detail.user.createdAt)} · 최근 접속 {relativeTime(detail.user.lastLoginAt)}</p>
              </span>
            </div>
          </header>
          <section className="ad-card">
            <header className="ad-card-head"><h2>참여한 작품 {detail.projects.length}개</h2><span className="ad-muted">누르면 활동 로그를 봅니다</span></header>
            <ul className="ad-list">
              {detail.projects.map((project) => (
                <li key={project.id} className="ad-clickable" onClick={() => go({ view: "projects", id: project.id })}>
                  <span className="ad-list-main">
                    <strong>{project.title || "제목 없음"} {project.archivedAt && <span className="ad-tag">보관됨</span>}</strong>
                    <small>{project.role === "owner" ? "소유자" : project.role === "writer" ? "작가" : "보기 전용"}</small>
                  </span>
                  <span className="ad-list-side"><small>갱신 {relativeTime(project.updatedAt)}</small></span>
                </li>
              ))}
              {detail.projects.length === 0 && <li className="ad-empty">참여한 작품이 없습니다.</li>}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

function ProjectsView({ projects, go }: { projects: ProjectRow[] | null; go: (route: Route) => void }) {
  const [query, setQuery] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [sort, setSort] = useState<"updated" | "cost" | "created">("updated");
  const rows = useMemo(() => {
    let list = (projects ?? []).filter((project) => showArchived || !project.archivedAt);
    const needle = query.trim().toLowerCase();
    if (needle) list = list.filter((project) => [project.title, project.ownerEmail, project.ownerName, project.id].some((value) => value?.toLowerCase().includes(needle)));
    if (sort === "cost") list = list.toSorted((left, right) => right.totalCostUsd - left.totalCostUsd);
    if (sort === "created") list = list.toSorted((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)));
    return list;
  }, [projects, query, showArchived, sort]);

  return (
    <section className="ad-card">
      <div className="ad-toolbar">
        <div className="ad-chips">
          <button type="button" className="ad-chip" aria-pressed={sort === "updated"} onClick={() => setSort("updated")}>최근 작업 순</button>
          <button type="button" className="ad-chip" aria-pressed={sort === "created"} onClick={() => setSort("created")}>최근 생성 순</button>
          <button type="button" className="ad-chip" aria-pressed={sort === "cost"} onClick={() => setSort("cost")}>AI 비용 순</button>
          <button type="button" className="ad-chip" aria-pressed={showArchived} onClick={() => setShowArchived((value) => !value)}>보관 작품 포함</button>
        </div>
        <input className="ad-search" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="제목·이메일로 찾기" aria-label="작품 검색" />
      </div>
      {!projects ? <p className="ad-empty">불러오는 중…</p> : (
        <div className="ad-table-wrap">
          <table className="ad-table">
            <thead><tr><th>작품</th><th>소유자</th><th className="num">멤버</th><th className="num">AI 호출</th><th className="num">AI 비용</th><th>마지막 작업</th><th /></tr></thead>
            <tbody>
              {rows.map((project) => (
                <tr key={project.id} className="ad-clickable" onClick={() => go({ view: "projects", id: project.id })}>
                  <td><strong>{project.title || "제목 없음"}</strong> {project.archivedAt && <span className="ad-tag">보관됨</span>}<br /><small className="ad-muted">만든 날 {formatDateTime(project.createdAt)}</small></td>
                  <td><span className="ad-person-text"><strong>{project.ownerEmail || "—"}</strong><small>{project.ownerName || ""}</small></span></td>
                  <td className="num">{count(project.memberCount)}</td>
                  <td className="num">{count(project.runCount)}</td>
                  <td className="num">{money(project.totalCostUsd)}</td>
                  <td className="ad-nowrap">{relativeTime(project.updatedAt)}</td>
                  <td className="ad-nowrap"><span className="ad-link">로그 보기 →</span></td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length === 0 && <p className="ad-empty">조건에 맞는 작품이 없습니다.</p>}
        </div>
      )}
    </section>
  );
}

const TASK_LABELS: Record<string, string> = {
  extract: "설정 추출", overview: "개요 제안", review: "검수", assist: "문장 도움", context: "물어보기",
  genesis: "작품 생성", continuity_review: "연속성 검수", scene_simulation: "장면 실험", split: "회차 나누기",
};

function AiView() {
  const [usage, setUsage] = useState<UsagePayload | null>(null);
  const [models, setModels] = useState<ModelsPayload | null>(null);
  const [days, setDays] = useState(7);
  useEffect(() => {
    setUsage(null);
    void loadJson<UsagePayload>(`/api/admin/usage?days=${days}`).then((result) => result.ok && setUsage(result.data));
  }, [days]);
  useEffect(() => {
    void loadJson<ModelsPayload>("/api/admin/models").then((result) => result.ok && setModels(result.data));
  }, []);
  const byTask = useMemo(() => {
    const map = new Map<string, { runs: number; cost: number; fallback: number }>();
    for (const row of usage?.rows ?? []) {
      const current = map.get(row.task) ?? { runs: 0, cost: 0, fallback: 0 };
      current.runs += row.runCount;
      current.cost += row.totalCostUsd;
      current.fallback += row.fallbackRunCount;
      map.set(row.task, current);
    }
    return [...map.entries()].sort(([, left], [, right]) => right.cost - left.cost);
  }, [usage]);
  const maxTaskCost = Math.max(0.0001, ...byTask.map(([, value]) => value.cost));

  return (
    <div className="ad-stack-lg">
      <div className="ad-chips">
        {[1, 7, 30, 90].map((value) => (
          <button key={value} type="button" className="ad-chip" aria-pressed={days === value} onClick={() => setDays(value)}>{value === 1 ? "24시간" : `${value}일`}</button>
        ))}
      </div>
      <div className="ad-stat-row">
        <div className="ad-stat"><span className="ad-stat-label">호출</span><span className="ad-stat-value">{usage ? `${count(usage.runCount)}회` : "…"}</span><span className="ad-stat-hint">{days === 1 ? "24시간" : `${days}일`}</span></div>
        <div className="ad-stat"><span className="ad-stat-label">비용</span><span className="ad-stat-value">{usage ? money(usage.totalCostUsd) : "…"}</span><span className="ad-stat-hint">추정치</span></div>
        <div className="ad-stat"><span className="ad-stat-label">대체 모델 비율</span><span className="ad-stat-value">{usage ? `${usage.fallbackRatePct}%` : "…"}</span><span className="ad-stat-hint">첫 모델이 실패해 다른 모델로 넘어간 비율</span></div>
        <div className="ad-stat"><span className="ad-stat-label">실패 후 재시도</span><span className="ad-stat-value">{usage ? `${count(usage.failedAttemptCount ?? 0)}회` : "…"}</span><span className="ad-stat-hint">결국 성공한 호출 포함</span></div>
      </div>
      <div className="ad-grid-2">
        <section className="ad-card">
          <header className="ad-card-head"><h2>기능별 비용</h2></header>
          <ul className="ad-hbars">
            {byTask.map(([task, value]) => (
              <li key={task}>
                <span className="ad-hbar-label">{TASK_LABELS[task] ?? task}</span>
                <span className="ad-hbar"><i style={{ width: `${Math.max(2, (value.cost / maxTaskCost) * 100)}%` }} /></span>
                <span className="ad-hbar-value">{money(value.cost)} · {count(value.runs)}회</span>
              </li>
            ))}
            {usage && byTask.length === 0 && <li className="ad-empty">이 기간에 호출이 없습니다.</li>}
          </ul>
        </section>
        <section className="ad-card">
          <header className="ad-card-head"><h2>모델 연결</h2>{models && <span className="ad-muted">롤아웃 {models.flags.rolloutStage} · 비용 한도 {models.flags.costCapUsd ? `$${models.flags.costCapUsd}` : "없음"}</span>}</header>
          {models && (
            <>
              <div className="ad-chips">
                {Object.entries(models.keys).map(([provider, ok]) => (
                  <span key={provider} className={`ad-pill tone-${ok ? "ok" : "idle"}`}>{provider} {ok ? "연결됨" : "키 없음"}</span>
                ))}
              </div>
              <ul className="ad-list">
                {models.studio.map((route) => (
                  <li key={route.task}>
                    <span className="ad-list-main"><strong>{TASK_LABELS[route.task] ?? route.task}</strong></span>
                    <span className="ad-chain">{route.chain.map((step) => step.model).join(" → ")}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </div>
      <section className="ad-card">
        <header className="ad-card-head"><h2>모델·기능별 상세</h2></header>
        <div className="ad-table-wrap">
          <table className="ad-table">
            <thead><tr><th>기능</th><th>모델</th><th className="num">호출</th><th className="num">비용</th><th className="num">대체</th><th className="num">평균 시간</th></tr></thead>
            <tbody>
              {(usage?.rows ?? []).map((row, index) => (
                <tr key={`${row.task}-${row.model}-${index}`}>
                  <td>{TASK_LABELS[row.task] ?? row.task}</td>
                  <td>{row.model} <small className="ad-muted">{row.provider}</small></td>
                  <td className="num">{count(row.runCount)}</td>
                  <td className="num">{money(row.totalCostUsd)}</td>
                  <td className="num">{count(row.fallbackRunCount)}</td>
                  <td className="num">{row.averageLatencyMs ? `${(row.averageLatencyMs / 1000).toFixed(1)}초` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function ActivityView({ projectTitles, go }: { projectTitles: Map<string, string>; go: (route: Route) => void }) {
  const [events, setEvents] = useState<ActivityEvent[] | null>(null);
  useEffect(() => {
    void loadJson<{ events: ActivityEvent[] }>("/api/admin/activity?limit=100").then((result) => setEvents(result.ok ? result.data.events : []));
  }, []);
  return (
    <section className="ad-card">
      <header className="ad-card-head"><h2>최근 100건</h2><span className="ad-muted">작품을 누르면 그 작품의 상세 로그로 갑니다</span></header>
      {!events ? <p className="ad-empty">불러오는 중…</p> : <ActivityTable events={events} projectTitles={projectTitles} go={go} />}
    </section>
  );
}

function InfraView() {
  const [health, setHealth] = useState<HealthPayload | null>(null);
  useEffect(() => {
    void loadJson<HealthPayload>("/api/admin/health").then((result) => result.ok && setHealth(result.data));
  }, []);
  if (!health) return <div className="ad-card"><p className="ad-empty">불러오는 중…</p></div>;
  const tone = health.ready.status === "ready" ? "ok" : health.ready.status === "degraded" ? "warn" : "danger";
  return (
    <div className="ad-stack-lg">
      <div className="ad-stat-row">
        <div className={`ad-stat tone-${tone}`}><span className="ad-stat-label">배포 상태</span><span className="ad-stat-value">{health.ready.status === "ready" ? "정상" : health.ready.status === "degraded" ? "주의" : "장애"}</span><span className="ad-stat-hint">{health.ready.status}</span></div>
        <div className={`ad-stat tone-${health.backup.status === "ok" ? "ok" : "warn"}`}><span className="ad-stat-label">마지막 백업</span><span className="ad-stat-value">{health.backup.ageHours != null ? `${health.backup.ageHours}시간 전` : "없음"}</span><span className="ad-stat-hint">{health.backup.dir}</span></div>
        <div className="ad-stat"><span className="ad-stat-label">로그인 방식</span><span className="ad-stat-value">{health.health.authMode}</span><span className="ad-stat-hint">사용량 원장 {health.ledgerKind}</span></div>
        <div className="ad-stat"><span className="ad-stat-label">롤아웃</span><span className="ad-stat-value">{health.flags.rolloutStage}</span><span className="ad-stat-hint">기능 공개 단계</span></div>
      </div>
      <section className="ad-card">
        <header className="ad-card-head"><h2>점검 항목</h2></header>
        <ul className="ad-list">
          {health.ready.checks.map((check) => {
            const checkTone = check.status === "pass" || check.status === "ok" || check.status === "ready" ? "ok" : check.status === "warn" ? "warn" : "danger";
            return (
              <li key={check.id}>
                <span className={`ad-dot ${checkTone}`} />
                <span className="ad-list-main"><strong>{check.id}</strong><small>{check.message}</small></span>
                <span className={`ad-pill tone-${checkTone}`}>{check.status}</span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
