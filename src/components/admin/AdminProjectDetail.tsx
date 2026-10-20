"use client";

import { useCallback, useEffect, useState } from "react";
import { AdminProjectLog, ProjectLogSummary, type ProjectLogPayload } from "./AdminProjectLog";
import { count, formatDateTime, initial, loadJson } from "./admin-format";

type Chapter = { id: string; title: string; order: number; content: string; characterCount: number; version: number; updatedAt: string | null; deletedAt: string | null };
type ProjectDetail = {
  project: { id: string; title: string; ownerEmail: string | null; ownerName: string | null; topic: string; genre: string; logline: string; premise: string; archivedAt: string | null };
  members: Array<{ id: string; email: string | null; displayName: string | null; role: string }>;
  chapters: Chapter[];
  sources: Array<{ id: string; label: string; kind: string; text: string }>;
  candidates: Array<{ id: string; kind: string; title: string; statement: string; detail: string | null; status: string }>;
  notes: Array<{ id: string; chapterId: string | null; kind: string; body: string; selectedText: string; status: string }>;
};
type PromptPayload = { task: string; disclaimer: string; messages: Array<{ role: string; content: string }> };
type TracePayload = { traces: Array<{ id?: string; at: string; task: string | null; model: string | null; outcome: string; messages: Array<{ role: string; content: string }>; completion: string | null; truncated: boolean }> };

type Tab = "log" | "manuscript" | "canon" | "sources" | "prompt" | "traces";

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "log", label: "활동 로그" },
  { id: "manuscript", label: "원고" },
  { id: "canon", label: "설정" },
  { id: "sources", label: "자료" },
  { id: "traces", label: "AI 호출 원문" },
  { id: "prompt", label: "프롬프트 미리보기" },
];

const PROMPT_TASKS = [
  { id: "overview", label: "개요" },
  { id: "extract", label: "설정 추출" },
  { id: "review", label: "검수" },
  { id: "assist", label: "문장 도움" },
  { id: "context", label: "물어보기" },
  { id: "genesis", label: "작품 생성" },
] as const;

const ROLE_LABEL: Record<string, string> = { owner: "소유자", writer: "작가", viewer: "보기 전용" };
const CANON_STATUS: Record<string, string> = { approved: "확정", pending: "검토 대기", rejected: "거절", retired: "폐기", planned: "계획" };

export function AdminProjectDetail({ projectId, onBack, onOpenUser }: { projectId: string; onBack: () => void; onOpenUser: (userId: string) => void }) {
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("log");
  const [log, setLog] = useState<ProjectLogPayload | null>(null);
  const [chapterId, setChapterId] = useState("");
  const [promptTask, setPromptTask] = useState("overview");
  const [prompt, setPrompt] = useState<PromptPayload | null>(null);
  const [traces, setTraces] = useState<TracePayload | null>(null);

  useEffect(() => {
    setDetail(null);
    setError(null);
    setLog(null);
    setTraces(null);
    setPrompt(null);
    setTab("log");
    void loadJson<ProjectDetail>(`/api/admin/projects/${encodeURIComponent(projectId)}`).then((result) => {
      if (!result.ok) {
        setError(result.status === 404 ? "작품을 찾을 수 없습니다." : result.error);
        return;
      }
      setDetail(result.data);
      setChapterId(result.data.chapters.find((chapter) => !chapter.deletedAt)?.id ?? result.data.chapters[0]?.id ?? "");
    });
  }, [projectId]);

  useEffect(() => {
    if (tab !== "prompt") return;
    setPrompt(null);
    void loadJson<PromptPayload>(
      `/api/admin/projects/${encodeURIComponent(projectId)}/prompt?task=${encodeURIComponent(promptTask)}&chapterId=${encodeURIComponent(chapterId)}`,
    ).then((result) => setPrompt(result.ok ? result.data : null));
  }, [projectId, tab, promptTask, chapterId]);

  useEffect(() => {
    if (tab !== "traces" || traces) return;
    void loadJson<TracePayload>(`/api/admin/llm-traces?projectId=${encodeURIComponent(projectId)}`).then((result) => setTraces(result.ok ? result.data : { traces: [] }));
  }, [projectId, tab, traces]);

  const onSummary = useCallback((payload: ProjectLogPayload) => setLog(payload), []);

  const liveChapters = detail?.chapters.filter((chapter) => !chapter.deletedAt) ?? [];
  const chapter = detail?.chapters.find((item) => item.id === chapterId) ?? liveChapters[0];
  const totalChars = liveChapters.reduce((sum, item) => sum + item.characterCount, 0);
  const owner = detail?.members.find((member) => member.role === "owner");

  return (
    <div className="ad-page">
      <button type="button" className="ad-back" onClick={onBack}>← 작품 목록</button>
      {error && <div className="ad-card"><p className="ad-empty">{error}</p></div>}
      {!detail && !error && <div className="ad-card"><p className="ad-empty">작품을 불러오는 중…</p></div>}
      {detail && (
        <>
          <header className="ad-hero">
            <div className="ad-hero-main">
              <div className="ad-hero-title">
                <h1>{detail.project.title || "제목 없음"}</h1>
                {detail.project.archivedAt && <span className="ad-tag">보관됨</span>}
                {detail.project.genre && <span className="ad-tag">{detail.project.genre}</span>}
              </div>
              {(detail.project.logline || detail.project.premise || detail.project.topic) && (
                <p className="ad-hero-sub">{detail.project.logline || detail.project.premise || detail.project.topic}</p>
              )}
              <p className="ad-hero-meta">
                회차 {count(liveChapters.length)}개 · {count(totalChars)}자 · 설정 {count(detail.candidates.length)}개 · 자료 {count(detail.sources.length)}개 · 읽기 전용
              </p>
            </div>
            <div className="ad-members">
              <span className="ad-stat-label">참여자</span>
              {detail.members.map((member) => (
                <button key={member.id} type="button" className="ad-person" onClick={() => onOpenUser(member.id)}>
                  <span className="ad-avatar">{initial(member.displayName, member.email)}</span>
                  <span className="ad-person-text">
                    <strong>{member.email || member.displayName || member.id}</strong>
                    <small>{member.displayName ? `${member.displayName} · ` : ""}{ROLE_LABEL[member.role] ?? member.role}</small>
                  </span>
                </button>
              ))}
              {detail.members.length === 0 && (
                <span className="ad-muted">{owner?.email || detail.project.ownerEmail || "참여자 정보 없음"}</span>
              )}
            </div>
          </header>

          <ProjectLogSummary log={log} />

          <nav className="ad-tabs" aria-label="작품 상세">
            {TABS.map((item) => (
              <button key={item.id} type="button" aria-current={tab === item.id ? "page" : undefined} onClick={() => setTab(item.id)}>
                {item.label}
              </button>
            ))}
          </nav>

          <div className="ad-card">
            {tab === "log" && <AdminProjectLog projectId={projectId} onSummary={onSummary} />}

            {tab === "manuscript" && (
              <div className="ad-split">
                <ul className="ad-chapter-list">
                  {liveChapters.map((item) => (
                    <li key={item.id}>
                      <button type="button" aria-current={chapter?.id === item.id ? "page" : undefined} onClick={() => setChapterId(item.id)}>
                        <strong>{item.title || `${item.order}화`}</strong>
                        <small>{count(item.characterCount)}자 · v{item.version} · {formatDateTime(item.updatedAt)}</small>
                      </button>
                    </li>
                  ))}
                  {liveChapters.length === 0 && <li className="ad-muted">회차가 없습니다.</li>}
                </ul>
                <div>
                  <article className="ad-reader">{chapter?.content || "(빈 회차)"}</article>
                  {detail.notes.filter((note) => !chapter || note.chapterId === chapter.id).length > 0 && (
                    <div className="ad-notes">
                      <h3>이 회차의 메모</h3>
                      {detail.notes.filter((note) => !chapter || note.chapterId === chapter.id).map((note) => (
                        <p key={note.id}><span className="ad-tag">{note.kind}</span> “{note.selectedText}” — {note.body}</p>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === "canon" && (
              <div className="ad-table-wrap">
                <table className="ad-table">
                  <thead><tr><th>상태</th><th>종류</th><th>제목</th><th>내용</th></tr></thead>
                  <tbody>
                    {detail.candidates.map((item) => (
                      <tr key={item.id}>
                        <td><span className={`ad-tag status-${item.status}`}>{CANON_STATUS[item.status] ?? item.status}</span></td>
                        <td>{item.kind}</td>
                        <td><strong>{item.title}</strong></td>
                        <td className="ad-wrap">{item.statement}{item.detail ? ` — ${item.detail}` : ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {detail.candidates.length === 0 && <p className="ad-empty">설정이 없습니다.</p>}
              </div>
            )}

            {tab === "sources" && (
              <div className="ad-stack">
                {detail.sources.map((source) => (
                  <details key={source.id} className="ad-disclosure">
                    <summary><strong>{source.label}</strong> <span className="ad-muted">{source.kind} · {count(source.text.length)}자</span></summary>
                    <article className="ad-reader">{source.text || "(빈 자료)"}</article>
                  </details>
                ))}
                {detail.sources.length === 0 && <p className="ad-empty">넣은 자료가 없습니다.</p>}
              </div>
            )}

            {tab === "prompt" && (
              <div className="ad-stack">
                <div className="ad-chips">
                  {PROMPT_TASKS.map((task) => (
                    <button key={task.id} type="button" className="ad-chip" aria-pressed={promptTask === task.id} onClick={() => setPromptTask(task.id)}>{task.label}</button>
                  ))}
                </div>
                {prompt?.disclaimer && <p className="ad-muted">{prompt.disclaimer}</p>}
                {!prompt && <p className="ad-empty">불러오는 중…</p>}
                {(prompt?.messages ?? []).map((message, index) => (
                  <article key={`${message.role}-${index}`} className="ad-code">
                    <span className="ad-code-role">{message.role}</span>
                    <pre>{message.content}</pre>
                  </article>
                ))}
              </div>
            )}

            {tab === "traces" && (
              <div className="ad-stack">
                <p className="ad-muted">모델에 실제로 보낸 내용과 받은 답입니다. 보관 기간이 지난 호출은 비용·시간 기록만 활동 로그에 남습니다.</p>
                {!traces && <p className="ad-empty">불러오는 중…</p>}
                {traces?.traces.length === 0 && <p className="ad-empty">저장된 호출 원문이 없습니다.</p>}
                {(traces?.traces ?? []).map((trace, index) => (
                  <details key={trace.id ?? `${trace.at}-${index}`} className="ad-disclosure">
                    <summary>
                      <strong>{trace.task ?? "작업"}</strong>
                      <span className="ad-muted">{formatDateTime(trace.at)} · {trace.model ?? "—"}</span>
                      <span className={`ad-tag ${trace.outcome === "success" ? "ok" : "danger"}`}>{trace.outcome === "success" ? "성공" : trace.outcome}</span>
                      {trace.truncated && <span className="ad-tag warn">잘림</span>}
                    </summary>
                    {trace.messages.map((message, messageIndex) => (
                      <article key={messageIndex} className="ad-code">
                        <span className="ad-code-role">{message.role}</span>
                        <pre>{message.content}</pre>
                      </article>
                    ))}
                    {trace.completion && (
                      <article className="ad-code answer">
                        <span className="ad-code-role">모델 답변</span>
                        <pre>{trace.completion}</pre>
                      </article>
                    )}
                  </details>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
