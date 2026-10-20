"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { count, formatClock, formatDay, loadJson, money, relativeTime } from "./admin-format";

type Category = "writer" | "ai" | "feedback" | "system" | "navigation";

type Entry = {
  id: string;
  at: string;
  category: Category;
  type: string;
  label: string;
  detail: string | null;
  tone: "ok" | "warn" | "danger" | "idle";
  actor: { id: string | null; email: string | null; name: string | null };
  chapter: { id: string; title: string | null } | null;
};

export type ProjectLogPayload = {
  entries: Entry[];
  summary: {
    total: number;
    byCategory: Record<Category, number>;
    aiCostUsd: number;
    aiRuns: number;
    aiFailures: number;
    charsAdded: number;
    lastActivityAt: string | null;
    actors: Array<{ id: string; email: string | null; name: string | null; count: number }>;
  };
  hasMore: boolean;
};

const CATEGORIES: Array<{ id: Category; label: string }> = [
  { id: "writer", label: "작가 활동" },
  { id: "ai", label: "AI 호출" },
  { id: "feedback", label: "피드백" },
  { id: "system", label: "시스템" },
  { id: "navigation", label: "화면 이동·클릭" },
];

const DEFAULT_ON: Category[] = ["writer", "ai", "feedback", "system"];

export function AdminProjectLog({ projectId, onSummary }: { projectId: string; onSummary?: (log: ProjectLogPayload) => void }) {
  const [log, setLog] = useState<ProjectLogPayload | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [enabled, setEnabled] = useState<Set<Category>>(new Set(DEFAULT_ON));
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (before?: string) => {
    setBusy(true);
    const params = new URLSearchParams({ limit: "200" });
    if (before) params.set("before", before);
    const result = await loadJson<ProjectLogPayload>(`/api/admin/projects/${encodeURIComponent(projectId)}/log?${params}`);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    setLog(result.data);
    setEntries((current) => (before ? current.concat(result.data.entries) : result.data.entries));
    if (!before) onSummary?.(result.data);
  }, [projectId, onSummary]);

  useEffect(() => {
    setEntries([]);
    void load();
  }, [load]);

  const counts = useMemo(() => {
    const result: Record<Category, number> = { writer: 0, ai: 0, feedback: 0, system: 0, navigation: 0 };
    for (const entry of entries) result[entry.category] += 1;
    return result;
  }, [entries]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return entries.filter((entry) => {
      if (!enabled.has(entry.category)) return false;
      if (!needle) return true;
      return [entry.label, entry.detail, entry.actor.email, entry.actor.name, entry.chapter?.title, entry.type]
        .some((value) => value?.toLowerCase().includes(needle));
    });
  }, [entries, enabled, query]);

  const days = useMemo(() => {
    const groups: Array<{ day: string; items: Entry[] }> = [];
    for (const entry of visible) {
      const day = entry.at.slice(0, 10);
      const last = groups[groups.length - 1];
      if (last && last.day === day) last.items.push(entry);
      else groups.push({ day, items: [entry] });
    }
    return groups;
  }, [visible]);

  const toggle = (category: Category) => {
    setEnabled((current) => {
      const next = new Set(current);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  };

  return (
    <div className="ad-log">
      <div className="ad-toolbar">
        <div className="ad-chips" role="group" aria-label="로그 종류">
          {CATEGORIES.map((category) => (
            <button
              key={category.id}
              type="button"
              className={`ad-chip cat-${category.id}`}
              aria-pressed={enabled.has(category.id)}
              onClick={() => toggle(category.id)}
            >
              <i aria-hidden />
              {category.label}
              <span className="ad-chip-count">{count(counts[category.id])}</span>
            </button>
          ))}
        </div>
        <input
          className="ad-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="이메일·회차·동작으로 찾기"
          aria-label="로그 검색"
        />
      </div>

      {error && <p className="ad-empty">로그를 불러오지 못했습니다: {error}</p>}
      {!log && !error && <p className="ad-empty">로그를 불러오는 중…</p>}
      {log && visible.length === 0 && <p className="ad-empty">조건에 맞는 기록이 없습니다.</p>}

      {days.map((group) => (
        <section key={group.day} className="ad-log-day">
          <h3>{formatDay(`${group.day}T12:00:00`)} <span>{count(group.items.length)}건</span></h3>
          <ol className="ad-timeline">
            {group.items.map((entry) => (
              <li key={entry.id} className={`ad-event tone-${entry.tone} cat-${entry.category}`}>
                <time dateTime={entry.at} title={new Date(entry.at).toLocaleString("ko-KR")}>{formatClock(entry.at)}</time>
                <span className="ad-event-dot" aria-hidden />
                <div className="ad-event-body">
                  <div className="ad-event-head">
                    <strong>{entry.label}</strong>
                    {entry.chapter && <span className="ad-tag">{entry.chapter.title || "회차"}</span>}
                    {entry.tone === "danger" && <span className="ad-tag danger">실패</span>}
                    {entry.tone === "warn" && <span className="ad-tag warn">주의</span>}
                  </div>
                  {entry.detail && <p>{entry.detail}</p>}
                </div>
                <span className="ad-event-actor" title={entry.actor.id ?? undefined}>
                  {entry.actor.email || entry.actor.name || (entry.actor.id ? entry.actor.id.slice(0, 12) : "—")}
                </span>
              </li>
            ))}
          </ol>
        </section>
      ))}

      {log?.hasMore && entries.length > 0 && (
        <div className="ad-more">
          <button type="button" className="admin-btn" disabled={busy} onClick={() => void load(entries[entries.length - 1].at)}>
            {busy ? "불러오는 중…" : "이전 기록 더 보기"}
          </button>
        </div>
      )}
    </div>
  );
}

export function ProjectLogSummary({ log }: { log: ProjectLogPayload | null }) {
  const summary = log?.summary;
  const cards = [
    { label: "마지막 활동", value: summary ? relativeTime(summary.lastActivityAt) : "…", hint: summary?.lastActivityAt ? new Date(summary.lastActivityAt).toLocaleString("ko-KR") : "" },
    { label: "쓴 글자", value: summary ? `${count(summary.charsAdded)}자` : "…", hint: "저장 기준 누적" },
    { label: "AI 호출", value: summary ? `${count(summary.aiRuns)}회` : "…", hint: summary ? `실패·대체 ${count(summary.aiFailures)}회` : "" },
    { label: "AI 비용", value: summary ? money(summary.aiCostUsd) : "…", hint: "추정치 · 누적" },
  ];
  return (
    <div className="ad-stat-row">
      {cards.map((card) => (
        <div key={card.label} className="ad-stat">
          <span className="ad-stat-label">{card.label}</span>
          <span className="ad-stat-value">{card.value}</span>
          <span className="ad-stat-hint">{card.hint}</span>
        </div>
      ))}
    </div>
  );
}
