"use client";

import { useEffect, useState } from "react";

type Chapter = { id: string; title: string; order: number; content: string; characterCount: number; version: number; updatedAt: string | null; deletedAt: string | null };
type ProjectDetail = {
  project: { id: string; title: string; ownerEmail: string | null; ownerName: string | null; topic: string; genre: string; logline: string; premise: string; archivedAt: string | null };
  members: Array<{ id: string; email: string | null; displayName: string | null; role: string }>;
  chapters: Chapter[];
  sources: Array<{ id: string; label: string; kind: string; text: string }>;
  candidates: Array<{ id: string; kind: string; title: string; statement: string; detail: string | null; status: string }>;
  notes: Array<{ id: string; chapterId: string | null; kind: string; body: string; selectedText: string; status: string }>;
};
type UserDetail = {
  user: { id: string; email: string | null; displayName: string | null; lastLoginAt: string | null };
  projects: Array<{ id: string; title: string; role: string; updatedAt: string | null; archivedAt: string | null }>;
};
type PromptPayload = { task: string; disclaimer: string; messages: Array<{ role: string; content: string }> };
type TracePayload = { traces: Array<{ id?: string; at: string; task: string | null; model: string | null; outcome: string; messages: Array<{ role: string; content: string }>; completion: string | null; truncated: boolean }> };

type InspectTab = "manuscript" | "canon" | "sources" | "prompt" | "traces";

async function loadJson<T>(path: string): Promise<T | null> {
  const response = await fetch(path, { credentials: "include" });
  if (!response.ok) return null;
  return await response.json() as T;
}

const PROMPT_TASKS = ["overview", "extract", "review", "assist", "context", "genesis"] as const;

export function AdminInspectPanel(props: {
  projectId?: string | null;
  userId?: string | null;
  onOpenProject: (projectId: string) => void;
  onClose: () => void;
}) {
  const [user, setUser] = useState<UserDetail | null>(null);
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [tab, setTab] = useState<InspectTab>("manuscript");
  const [chapterId, setChapterId] = useState<string>("");
  const [promptTask, setPromptTask] = useState<string>("overview");
  const [prompt, setPrompt] = useState<PromptPayload | null>(null);
  const [traces, setTraces] = useState<TracePayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    setProject(null);
    setUser(null);
    setPrompt(null);
    setTraces(null);
    setTab("manuscript");
    if (props.userId && !props.projectId) {
      void loadJson<UserDetail>(`/api/admin/users/${encodeURIComponent(props.userId)}`).then((data) => {
        if (!data) setError("사용자를 열 수 없습니다.");
        else setUser(data);
      });
    }
    if (props.projectId) {
      void loadJson<ProjectDetail>(`/api/admin/projects/${encodeURIComponent(props.projectId)}`).then((data) => {
        if (!data) setError("작품을 열 수 없습니다.");
        else {
          setProject(data);
          setChapterId(data.chapters.find((chapter) => !chapter.deletedAt)?.id ?? data.chapters[0]?.id ?? "");
        }
      });
    }
  }, [props.projectId, props.userId]);

  useEffect(() => {
    if (!props.projectId || tab !== "prompt") return;
    void loadJson<PromptPayload>(
      `/api/admin/projects/${encodeURIComponent(props.projectId)}/prompt?task=${encodeURIComponent(promptTask)}&chapterId=${encodeURIComponent(chapterId)}`,
    ).then((data) => setPrompt(data));
  }, [props.projectId, tab, promptTask, chapterId]);

  useEffect(() => {
    if (!props.projectId || tab !== "traces") return;
    void loadJson<TracePayload>(`/api/admin/llm-traces?projectId=${encodeURIComponent(props.projectId)}`).then(setTraces);
  }, [props.projectId, tab]);

  const chapter = project?.chapters.find((item) => item.id === chapterId) ?? project?.chapters[0];

  return (
    <section className="admin-panel admin-inspect">
      <div className="admin-inspect-head">
        <div>
          <h2>{project?.project.title || user?.user.displayName || "상세"}</h2>
          <p className="admin-muted">
            {project
              ? `${project.project.ownerName || "—"} · ${project.project.ownerEmail || "—"} · 읽기 전용`
              : user
                ? `${user.user.email || "—"}`
                : "불러오는 중…"}
          </p>
        </div>
        <button type="button" onClick={props.onClose}>닫기</button>
      </div>
      {error && <p className="admin-muted">{error}</p>}
      {user && !project && (
        <table className="admin-table">
          <thead><tr><th>작품</th><th>역할</th></tr></thead>
          <tbody>
            {user.projects.map((item) => (
              <tr key={item.id}>
                <td>
                  <button type="button" className="admin-linkish" onClick={() => props.onOpenProject(item.id)}>
                    {item.title}{item.archivedAt ? " (보관)" : ""}
                  </button>
                </td>
                <td>{item.role}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {project && (
        <>
          <p className="admin-muted">{project.project.genre} · {project.project.logline || project.project.premise || project.project.topic}</p>
          <div className="admin-filters">
            {(["manuscript", "canon", "sources", "prompt", "traces"] as InspectTab[]).map((item) => (
              <button key={item} type="button" aria-current={tab === item ? "page" : undefined} onClick={() => setTab(item)}>
                {item === "manuscript" ? "원고" : item === "canon" ? "설정" : item === "sources" ? "자료" : item === "prompt" ? "프롬프트" : "호출 이력"}
              </button>
            ))}
          </div>
          {tab === "manuscript" && (
            <>
              <div className="admin-filters">
                {project.chapters.filter((item) => !item.deletedAt).map((item) => (
                  <button key={item.id} type="button" aria-current={chapter?.id === item.id ? "page" : undefined} onClick={() => setChapterId(item.id)}>
                    {item.title || item.id} · {item.characterCount}자
                  </button>
                ))}
              </div>
              <article className="admin-manuscript">{chapter?.content || "(빈 회차)"}</article>
              {project.notes.length > 0 && (
                <div>
                  <h2>노트</h2>
                  {project.notes.map((note) => (
                    <p key={note.id} className="admin-muted">{note.kind} · {note.selectedText} — {note.body}</p>
                  ))}
                </div>
              )}
            </>
          )}
          {tab === "canon" && (
            <table className="admin-table">
              <thead><tr><th>상태</th><th>종류</th><th>제목</th><th>서술</th></tr></thead>
              <tbody>
                {project.candidates.map((item) => (
                  <tr key={item.id}>
                    <td>{item.status}</td>
                    <td>{item.kind}</td>
                    <td>{item.title}</td>
                    <td>{item.statement}{item.detail ? ` — ${item.detail}` : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {tab === "sources" && project.sources.map((source) => (
            <article key={source.id} className="admin-manuscript">
              <strong>{source.label}</strong>
              <p>{source.text || "(빈 자료)"}</p>
            </article>
          ))}
          {tab === "prompt" && (
            <>
              <p className="admin-muted">{prompt?.disclaimer}</p>
              <div className="admin-filters">
                {PROMPT_TASKS.map((task) => (
                  <button key={task} type="button" aria-current={promptTask === task ? "page" : undefined} onClick={() => setPromptTask(task)}>
                    {task}
                  </button>
                ))}
              </div>
              {(prompt?.messages ?? []).map((message, index) => (
                <article key={`${message.role}-${index}`} className="admin-prompt">
                  <strong>{message.role}</strong>
                  <pre>{message.content}</pre>
                </article>
              ))}
            </>
          )}
          {tab === "traces" && (
            <>
              <p className="admin-muted">배포 이후 호출만 원문이 있습니다. 그 전은 사용량 메타만 남습니다.</p>
              {(traces?.traces ?? []).length === 0 && <p className="admin-muted">아직 저장된 호출 원문이 없습니다.</p>}
              {(traces?.traces ?? []).map((trace, index) => (
                <article key={trace.id ?? `${trace.at}-${index}`} className="admin-prompt">
                  <strong>{trace.at} · {trace.task} · {trace.model} · {trace.outcome}{trace.truncated ? " · 잘림" : ""}</strong>
                  {trace.messages.map((message, messageIndex) => (
                    <pre key={`${trace.at}-${messageIndex}`}>{message.role}: {message.content}</pre>
                  ))}
                  {trace.completion && <pre>assistant: {trace.completion}</pre>}
                </article>
              ))}
            </>
          )}
        </>
      )}
    </section>
  );
}
