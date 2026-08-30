"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { client, type ManuscriptPreview } from "./client";
import { FileDropzone } from "./FileDropzone";
import { ThemeToggle } from "./ThemeToggle";
import { isManuscriptFilename, manuscriptFormatError } from "@/lib/atlas2/manuscript-formats";
import { readLastStudio } from "@/lib/atlas2/last-studio";
import { FE15 } from "@/lib/atlas2/studio-copy";
import type { ProjectSummary } from "@/lib/atlas2/types";
import type { ProjectsLoadState } from "./useAtlasSession";

const EXAMPLES = [
  "회귀한 검사의 두 번째 결투",
  "학원물 주인공이 설정집을 잃어버린 이야기",
  "밤마다 문이 바뀌는 기록관",
];

function formatUpdatedAt(timestamp: number) {
  return new Date(timestamp).toLocaleDateString("ko-KR", { year: "numeric", month: "short", day: "numeric" });
}

function roleLabel(role?: ProjectSummary["role"]) {
  if (role === "writer") return "작성";
  if (role === "viewer") return "보기";
  return "소유";
}

export function ProjectManager({
  projects,
  archived = [],
  busy,
  onRefresh,
  onOpen,
  onContinue,
  onArchive,
  onRestore,
  onStart,
  onStartFromManuscript,
  onStartFromBatch,
  onRestoreFromBackup,
  onOverwriteFromBackup,
  sessionUser,
  loadState = "ready",
  onRetryProjects,
}: {
  projects: ProjectSummary[];
  archived?: ProjectSummary[];
  busy: string | null;
  onRefresh: () => void;
  onOpen: (id: string) => void;
  onContinue: (project: ProjectSummary) => void;
  onArchive: (id: string) => void;
  onRestore: (id: string) => void;
  onStart: (topic: string) => void;
  onStartFromManuscript: (input: { title: string; chapterTitle: string; content?: string; file?: File }) => void;
  onStartFromBatch: (title: string, files: File[], onProgress: (done: number, total: number) => void) => Promise<void>;
  onRestoreFromBackup: (backup: unknown) => void;
  onOverwriteFromBackup: (id: string, backup: unknown) => void;
  sessionUser: { email: string | null; displayName: string | null } | null;
  loadState?: ProjectsLoadState;
  onRetryProjects?: () => void;
}) {
  const [topic, setTopic] = useState("");
  const [entry, setEntry] = useState<"manuscript" | "idea">("manuscript");
  const [manuscriptTitle, setManuscriptTitle] = useState("");
  const [chapterTitle, setChapterTitle] = useState("1화");
  const [manuscript, setManuscript] = useState("");
  const [manuscriptFile, setManuscriptFile] = useState<File | null>(null);
  const [manuscriptFiles, setManuscriptFiles] = useState<File[]>([]);
  const [uploadProgress, setUploadProgress] = useState({ done: 0, total: 0 });
  const [preview, setPreview] = useState<ManuscriptPreview | null>(null);
  const [previewState, setPreviewState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [previewError, setPreviewError] = useState("");
  const titleTouched = useRef(false);
  const chapterTitleTouched = useRef(false);
  const manuscriptFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    onRefresh();
  }, [onRefresh]);

  const submit = () => {
    if (topic.trim().length >= 2 && !busy) onStart(topic.trim());
  };

  const submitManuscript = () => {
    if (!busy && manuscriptFiles.length > 0) {
      void onStartFromBatch(manuscriptTitle.trim(), manuscriptFiles, (done, total) => setUploadProgress({ done, total })).catch(() => undefined);
    } else if (!busy && (manuscript.trim().length >= 2 || manuscriptFile)) {
      onStartFromManuscript({
        title: manuscriptTitle.trim(),
        chapterTitle: chapterTitle.trim() || "1화",
        content: manuscript,
        file: manuscriptFile || undefined,
      });
    }
  };

  const chooseFiles = async (incoming: File[]) => {
    const files = incoming.slice().sort((a, b) => a.name.localeCompare(b.name, "ko", { numeric: true }));
    const unsupported = files.find((file) => !isManuscriptFilename(file.name));
    const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
    if (files.length > 50) { setPreviewState("error"); setPreviewError("한 번에 파일 50개까지 올릴 수 있습니다."); return; }
    if (totalBytes > 200 * 1024 * 1024) { setPreviewState("error"); setPreviewError("전체 파일 크기는 200MB까지입니다."); return; }
    if (unsupported) { setPreviewState("error"); setPreviewError(manuscriptFormatError(unsupported.name)); return; }
    setManuscriptFiles(files);
    setManuscriptFile(null);
    setManuscript("");
    setPreviewError("");
    setPreviewState("loading");
    try {
      const result = await client.previewManuscript(files[0]);
      setPreview(result);
      setPreviewState("ready");
      if (!titleTouched.current) setManuscriptTitle(result.suggestedProjectTitle);
      if (!chapterTitleTouched.current) setChapterTitle(result.suggestedChapterTitle);
    } catch (error) {
      setPreviewState("error");
      setPreviewError((error as Error).message);
      setManuscriptFiles([]);
    }
  };

  const moveStartFile = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= manuscriptFiles.length) return;
    setManuscriptFiles((current) => {
      const next = current.slice();
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const chooseFile = async (file: File) => {
    setManuscriptFile(file);
    setManuscriptFiles([]);
    setPreview(null);
    setPreviewError("");
    setPreviewState("loading");
    try {
      const result = await client.previewManuscript(file);
      setPreview(result);
      setPreviewState("ready");
      if (!titleTouched.current) setManuscriptTitle(result.suggestedProjectTitle);
      if (!chapterTitleTouched.current) setChapterTitle(result.suggestedChapterTitle);
    } catch (error) {
      setPreviewState("error");
      setPreviewError((error as Error).message);
      setManuscriptFile(null);
    }
  };

  useEffect(() => {
    if (manuscriptFile || manuscript.trim().length < 2) return;
    const timer = window.setTimeout(() => {
      void client.previewPastedManuscript(manuscript).then((result) => {
        if (!titleTouched.current) setManuscriptTitle(result.suggestedProjectTitle);
        if (!chapterTitleTouched.current) setChapterTitle(result.suggestedChapterTitle);
      }).catch(() => undefined);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [manuscript, manuscriptFile]);

  const confirmArchive = (project: ProjectSummary) => {
    if (!window.confirm(`"${project.title}" 작품을 보관할까요? 30일 안에 이 목록에서 되돌릴 수 있습니다.`)) return;
    onArchive(project.id);
  };

  const last = typeof window === "undefined" ? null : readLastStudio();
  const continueProject = last ? projects.find((project) => project.id === last.projectId) : projects[0];

  return (
    <div className="home">
      <div className="home-inner">
        <div className="home-toolbar">
          <p className="kicker"><Link href={"/intro" as Route}>ATLAS</Link> · {FE15.myWorks}</p>
          <div className="home-toolbar-actions">
            <Link href={"/intro" as Route} className="text-command">{FE15.productIntro}</Link>
            <ThemeToggle />
          </div>
        </div>
        <h1>{FE15.myWorks}</h1>
        <p className="lede">어제 쓰던 회차로 바로 들어가거나, 아래에서 새 작품을 만듭니다.</p>

        {continueProject && (
          <section className="continue-banner" aria-label="이어서 쓰기">
            <button
              type="button"
              className="btn btn-primary"
              data-testid="continue-writing"
              onClick={() => onContinue(continueProject)}
            >
              {continueProject.recentChapterTitle || "최근 회차"} {FE15.continueWriting}
            </button>
            <span className="continue-banner-meta">{continueProject.title}</span>
          </section>
        )}

        <section className="recent" aria-labelledby="projects-heading">
          <h2 id="projects-heading" className="lbl">{FE15.myWorks}</h2>
          {loadState === "loading" || loadState === "idle" ? (
            <p className="empty-note" data-testid="projects-loading">작품 목록을 불러오는 중</p>
          ) : loadState === "error" ? (
            <p className="inline-error" role="alert" data-testid="projects-error">
              작품 목록을 불러오지 못했습니다.
              {onRetryProjects && <button className="btn btn-sm" onClick={onRetryProjects}>다시 시도</button>}
            </p>
          ) : loadState === "empty" || projects.length === 0 ? (
            <p className="empty-note" data-testid="projects-empty">아직 작품이 없습니다. 아래에서 새 작품을 만드세요.</p>
          ) : (
            <div className="recent-grid">
              {projects.map((project) => (
                <article key={project.id} className="recent-card">
                  <button type="button" className="recent-card-open" onClick={() => onContinue(project)}>
                    <div className="rt">{project.title || "제목 없음"}</div>
                    <div className="rm">
                      {project.genre && <span>{project.genre}</span>}
                      <span>{project.recentChapterTitle || `${project.manuscriptCount}회차`}</span>
                      <span>{(project.characterCount || 0).toLocaleString("ko-KR")}자</span>
                      {(project.pendingCanonCount || 0) > 0 && <span>검토 {project.pendingCanonCount}</span>}
                      {(project.revalidationCount || 0) > 0 && <span>재확인 {project.revalidationCount}</span>}
                      {project.role && project.role !== "owner" && <span>{roleLabel(project.role)}</span>}
                      <span>{formatUpdatedAt(project.updatedAt)}</span>
                    </div>
                  </button>
                  <div className="recent-card-actions">
                    <button type="button" className="btn btn-sm btn-primary" onClick={() => onContinue(project)}>{FE15.continueWriting}</button>
                    <button type="button" className="btn btn-sm" onClick={() => onOpen(project.id)}>{FE15.manageWork}</button>
                  </div>
                  {(!project.role || project.role === "owner") && (
                    <div className="recent-card-secondary">
                      <button type="button" className="btn btn-sm btn-ghost" onClick={() => confirmArchive(project)} disabled={!!busy}>{FE15.archive}</button>
                      <label className="btn btn-sm btn-ghost">
                        JSON으로 덮어쓰기
                        <input
                          type="file"
                          accept="application/json,.json"
                          hidden
                          aria-label={`${project.title} JSON 덮어쓰기`}
                          onChange={(event) => {
                            const file = event.target.files?.[0];
                            event.target.value = "";
                            if (!file) return;
                            if (!window.confirm(`"${project.title}" 작품을 이 JSON 백업으로 덮어쓸까요? 현재 원고는 백업 내용으로 바뀝니다.`)) return;
                            void file.text().then((text) => {
                              try {
                                onOverwriteFromBackup(project.id, JSON.parse(text));
                              } catch {
                                window.alert("JSON 파일을 읽지 못했습니다.");
                              }
                            });
                          }}
                        />
                      </label>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>

        {archived.length > 0 && (
          <section className="recent" aria-labelledby="archived-heading">
            <h2 id="archived-heading" className="lbl">보관한 작품 · 30일</h2>
            <div className="recent-grid">
              {archived.map((project) => (
                <article key={project.id} className="recent-card recent-card-archived">
                  <div className="recent-card-open">
                    <div className="rt">{project.title || "제목 없음"}</div>
                  </div>
                  <div className="recent-card-actions">
                    <button type="button" className="btn btn-sm" onClick={() => onRestore(project.id)} disabled={!!busy}>{FE15.restore}</button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        <section className="project-new" aria-labelledby="new-project-heading">
          <h2 id="new-project-heading" className="lbl">새 작품</h2>
          <div className="entry-tabs" role="tablist" aria-label="작품 시작 방식">
            <button
              id="manuscript-tab"
              role="tab"
              aria-controls="manuscript-panel"
              aria-selected={entry === "manuscript"}
              onClick={() => setEntry("manuscript")}
              className={entry === "manuscript" ? "active" : ""}
            >
              내 원고
            </button>
            <button
              id="idea-tab"
              role="tab"
              aria-controls="idea-panel"
              aria-selected={entry === "idea"}
              onClick={() => setEntry("idea")}
              className={entry === "idea" ? "active" : ""}
            >
              한 줄 아이디어
            </button>
          </div>

          {entry === "manuscript" ? (
            <div className="manuscript-starter" id="manuscript-panel" role="tabpanel" aria-labelledby="manuscript-tab">
              <div className="grid-2">
                <div className="field-group">
                  <label className="label">작품 제목 <span className="suggestion-note">제안 후 수정 가능</span></label>
                  <input className="field" value={manuscriptTitle} onChange={(e) => { titleTouched.current = true; setManuscriptTitle(e.target.value); }} placeholder="원고에서 제안합니다" />
                </div>
                <div className="field-group">
                  <label className="label">{manuscriptFiles.length > 1 ? "회차 제목" : "첫 회차 제목"} <span className="suggestion-note">{manuscriptFiles.length > 1 ? "파일별 제안" : "제안 후 수정 가능"}</span></label>
                  <input className="field" value={manuscriptFiles.length > 1 ? `${manuscriptFiles.length}개 파일에서 각각 제안합니다` : chapterTitle} onChange={(e) => { chapterTitleTouched.current = true; setChapterTitle(e.target.value); }} placeholder="1화" readOnly={manuscriptFiles.length > 1} />
                </div>
              </div>
              <label className="label field-label-spaced" htmlFor="manuscript-paste">원고 붙여넣기</label>
              <textarea id="manuscript-paste" className="field" value={manuscript} onChange={(e) => { setManuscript(e.target.value); setManuscriptFile(null); setManuscriptFiles([]); }} placeholder="이미 쓴 원고를 그대로 붙여넣으세요." aria-label="원고 붙여넣기" />
              <div className="input-divider"><span>또는 파일 가져오기</span></div>
              <FileDropzone
                inputRef={manuscriptFileRef}
                onFile={(file) => void chooseFile(file)}
                onFiles={(files) => void chooseFiles(files)}
                multiple
                onReject={(message) => { setPreviewState("error"); setPreviewError(`원고 ${message}`); }}
                state={previewState}
                title="TXT · Markdown · Word · PDF · HWPX 원고"
                detail="웹소설 원고 파일을 끌어 놓거나 아래 버튼으로 선택하세요. 한 파일에 여러 화가 있으면 회차로 나눕니다."
                disabled={!!busy}
              >
                {preview && (
                  <div className="file-preview">
                    <b>{manuscriptFiles.length > 1 ? `${manuscriptFiles.length}개 파일` : preview.filename}</b>
                    <span>
                      {manuscriptFiles.length > 1
                        ? `전체 ${(manuscriptFiles.reduce((sum, file) => sum + file.size, 0) / 1024 / 1024).toFixed(1)}MB · 파일명 순서로 가져옵니다`
                        : `${preview.kind.toUpperCase()} · ${(preview.size / 1024).toFixed(1)}KB · ${preview.characterCount.toLocaleString("ko-KR")}자${preview.chapterCount && preview.chapterCount > 1 ? ` · ${preview.chapterCount}개 회차` : ""}`}
                    </span>
                    {preview.warnings.length > 0 && preview.warnings.map((warning) => (
                      <span key={warning}>{warning}</span>
                    ))}
                  </div>
                )}
                {previewError && <div className="inline-error" role="alert">{previewError}</div>}
              </FileDropzone>
              {manuscriptFiles.length > 1 && (
                <div className="selected-files" aria-label="가져올 회차 순서">
                  {manuscriptFiles.map((file, index) => (
                    <div key={`${file.name}-${file.lastModified}`}>
                      <span><b>{index + 1}</b>{file.name}</span>
                      <div>
                        <button className="icon-command" title="위로 이동" onClick={() => moveStartFile(index, -1)} disabled={index === 0}>↑</button>
                        <button className="icon-command" title="아래로 이동" onClick={() => moveStartFile(index, 1)} disabled={index === manuscriptFiles.length - 1}>↓</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <div className="manuscript-start-actions">
                <span className="file-picked">{busy && uploadProgress.total ? `${uploadProgress.done}/${uploadProgress.total} 업로드됨` : preview ? (manuscriptFiles.length > 1 ? "저장 후 원하는 시점에 전체 분석을 시작할 수 있습니다." : "저장하면 바로 이어서 쓸 수 있습니다.") : "붙여넣기 또는 최대 50개 파일을 사용하세요."}</span>
                <button className="btn btn-primary" onClick={submitManuscript} disabled={!!busy || previewState === "loading" || (!manuscriptFile && manuscriptFiles.length === 0 && manuscript.trim().length < 2)}>
                  {busy ? <span className="spinner" /> : manuscriptFiles.length > 1 ? `${manuscriptFiles.length}개 원고 가져오기` : "원고 작업실 열기"}
                </button>
              </div>
            </div>
          ) : (
            <div id="idea-panel" role="tabpanel" aria-labelledby="idea-tab">
              <div className="starter">
                <input value={topic} onChange={(e) => setTopic(e.target.value)} onKeyDown={(e) => e.key === "Enter" && submit()} placeholder="만들고 싶은 콘텐츠나 프로젝트를 한 줄로 적어보세요" aria-label="프로젝트 아이디어" />
                <button className="btn btn-primary" onClick={submit} disabled={!!busy || topic.trim().length < 2}>{busy ? <span className="spinner" /> : "프로젝트 만들기"}</button>
              </div>
              <div className="home-examples">
                <span className="lbl">예시</span>
                {EXAMPLES.map((ex) => <button key={ex} className="tag-btn" onClick={() => setTopic(ex)}>{ex.length > 26 ? `${ex.slice(0, 24)}…` : ex}</button>)}
              </div>
            </div>
          )}
        </section>

        <section className="project-new" aria-labelledby="backup-heading">
          <h2 id="backup-heading" className="lbl">JSON 백업으로 열기</h2>
          <p className="empty-note">다른 기기에서 받은 백업으로 새 작품을 만듭니다. 인증 정보가 들어 있는 파일은 거부합니다.</p>
          <label className="btn">
            JSON 올리기
            <input
              type="file"
              accept="application/json,.json"
              hidden
              data-testid="backup-upload"
              aria-label="JSON 백업 올리기"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                void file.text().then((text) => {
                  try {
                    onRestoreFromBackup(JSON.parse(text));
                  } catch {
                    window.alert("JSON 파일을 읽지 못했습니다.");
                  }
                });
              }}
            />
          </label>
        </section>
      </div>

      <footer className="home-foot">
        <span>ATLAS</span>
        {sessionUser && <span>{sessionUser.displayName || sessionUser.email || "로그인 사용자"}</span>}
      </footer>
    </div>
  );
}
