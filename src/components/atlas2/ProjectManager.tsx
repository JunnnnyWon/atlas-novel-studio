"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import { client, type ManuscriptPreview } from "./client";
import { FileDropzone } from "./FileDropzone";
import { ThemeToggle } from "./ThemeToggle";
import { Menu } from "./Menu";
import { Icon } from "./Icon";
import { useConfirm } from "./Confirm";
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
  const diff = Date.now() - timestamp;
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return "방금 수정";
  if (diff < hour) return `${Math.floor(diff / minute)}분 전 수정`;
  if (diff < day) return `${Math.floor(diff / hour)}시간 전 수정`;
  if (diff < 7 * day) return `${Math.floor(diff / day)}일 전 수정`;
  return `${new Date(timestamp).toLocaleDateString("ko-KR", { year: "numeric", month: "short", day: "numeric" })} 수정`;
}

function roleLabel(role?: ProjectSummary["role"]) {
  if (role === "writer") return "공동 작성";
  if (role === "viewer") return "보기 전용";
  return "";
}

async function readJsonFile(file: File): Promise<unknown> {
  const text = await file.text();
  return JSON.parse(text);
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
  onNotify,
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
  onNotify?: (message: string, error?: boolean) => void;
  sessionUser: { email: string | null; displayName: string | null } | null;
  loadState?: ProjectsLoadState;
  onRetryProjects?: () => void;
}) {
  const confirm = useConfirm();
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
  const [lastProjectId, setLastProjectId] = useState<string | null>(null);
  const titleTouched = useRef(false);
  const chapterTitleTouched = useRef(false);
  const manuscriptFileRef = useRef<HTMLInputElement>(null);
  const overwriteInputRef = useRef<HTMLInputElement>(null);
  const overwriteTargetRef = useRef<ProjectSummary | null>(null);
  const newWorkRef = useRef<HTMLElement>(null);

  useEffect(() => {
    onRefresh();
  }, [onRefresh]);

  useEffect(() => {
    setLastProjectId(readLastStudio()?.projectId ?? null);
  }, []);

  const notify = (message: string, error = false) => {
    if (onNotify) onNotify(message, error);
  };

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

  const clearFiles = () => {
    setManuscriptFile(null);
    setManuscriptFiles([]);
    setPreview(null);
    setPreviewState("idle");
    setPreviewError("");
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

  const confirmArchive = async (project: ProjectSummary) => {
    const ok = await confirm({
      title: `"${project.title || "제목 없음"}"을 보관할까요?`,
      body: "목록에서 숨깁니다. 30일 안에 아래 '보관한 작품'에서 되돌릴 수 있습니다.",
      confirmLabel: "보관",
    });
    if (ok) onArchive(project.id);
  };

  const pickOverwrite = (project: ProjectSummary) => {
    overwriteTargetRef.current = project;
    overwriteInputRef.current?.click();
  };

  const onOverwriteFile = async (file: File) => {
    const project = overwriteTargetRef.current;
    overwriteTargetRef.current = null;
    if (!project) return;
    let backup: unknown;
    try {
      backup = await readJsonFile(file);
    } catch {
      notify("백업 파일을 읽지 못했습니다. ATLAS에서 받은 .json 파일인지 확인하세요.", true);
      return;
    }
    const ok = await confirm({
      title: `"${project.title || "제목 없음"}"을 백업으로 덮어쓸까요?`,
      body: `현재 원고와 설정이 "${file.name}"의 내용으로 바뀝니다. 되돌릴 수 없으니, 필요하면 먼저 작업실에서 전체 백업을 받아 두세요.`,
      confirmLabel: "덮어쓰기",
      danger: true,
    });
    if (ok) onOverwriteFromBackup(project.id, backup);
  };

  const restoreBackupFile = async (file: File) => {
    try {
      onRestoreFromBackup(await readJsonFile(file));
    } catch {
      notify("백업 파일을 읽지 못했습니다. ATLAS에서 받은 .json 파일인지 확인하세요.", true);
    }
  };

  const scrollToNewWork = () => {
    newWorkRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    window.setTimeout(() => {
      newWorkRef.current?.querySelector<HTMLElement>("textarea, input")?.focus({ preventScroll: true });
    }, 350);
  };

  const continueProject = (lastProjectId && projects.find((project) => project.id === lastProjectId)) || projects[0];
  const canSubmitManuscript = !busy && previewState !== "loading" && (Boolean(manuscriptFile) || manuscriptFiles.length > 0 || manuscript.trim().length >= 2);
  const hasFiles = Boolean(manuscriptFile) || manuscriptFiles.length > 0;
  const userName = sessionUser ? (sessionUser.displayName || sessionUser.email || "로그인 사용자") : null;

  return (
    <div className="projects-page">
      <header className="app-bar">
        <div className="app-bar-inner">
          <Link href={"/intro" as Route} className="wordmark" aria-label="ATLAS 제품 소개">
            <span className="mark">ATL<b>A</b>S</span>
          </Link>
          <nav className="app-bar-actions" aria-label="계정과 화면">
            <Link href={"/intro" as Route} className="btn btn-sm btn-ghost">{FE15.productIntro}</Link>
            <ThemeToggle />
            {userName && <span className="app-bar-user" title={sessionUser?.email || undefined}>{userName}</span>}
          </nav>
        </div>
      </header>

      <main className="projects-main">
        <div className="projects-head">
          <div>
            <h1>{FE15.myWorks}</h1>
            <p className="lede">쓰던 회차로 바로 돌아가거나 새 작품을 시작하세요.</p>
          </div>
          {loadState === "ready" && projects.length > 0 && (
            <button type="button" className="btn btn-lg" onClick={scrollToNewWork}>
              <Icon name="plus" />
              새 작품
            </button>
          )}
        </div>

        {continueProject && loadState === "ready" && (
          <section className="continue-card" aria-label="이어서 쓰기">
            <div className="continue-card-text">
              <span className="eyebrow">이어서 쓰기</span>
              <strong>{continueProject.recentChapterTitle || "최근 회차"}</strong>
              <span className="continue-card-meta">{continueProject.title || "제목 없음"} · {formatUpdatedAt(continueProject.updatedAt)}</span>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-lg"
              data-testid="continue-writing"
              onClick={() => onContinue(continueProject)}
            >
              {FE15.continueWriting}
            </button>
          </section>
        )}

        <section className="projects-section" aria-labelledby="projects-heading">
          <div className="projects-section-head">
            <h2 id="projects-heading">작품 {loadState === "ready" ? <span className="count">{projects.length}</span> : null}</h2>
          </div>
          {loadState === "loading" || loadState === "idle" ? (
            <div className="project-grid" data-testid="projects-loading" aria-busy="true" aria-label="작품 목록을 불러오는 중">
              {[0, 1, 2].map((index) => <div key={index} className="project-card project-card-skeleton" />)}
            </div>
          ) : loadState === "error" ? (
            <div className="projects-empty" role="alert" data-testid="projects-error">
              <strong>작품 목록을 불러오지 못했습니다.</strong>
              <span>네트워크 상태를 확인한 뒤 다시 시도하세요. 작품이 사라진 것은 아닙니다.</span>
              {onRetryProjects && <button className="btn" onClick={onRetryProjects}>다시 시도</button>}
            </div>
          ) : loadState === "empty" || projects.length === 0 ? (
            <div className="projects-empty" data-testid="projects-empty">
              <strong>아직 작품이 없습니다.</strong>
              <span>이미 쓴 원고를 붙여넣거나 파일로 가져오면 바로 이어서 쓸 수 있는 작업실이 열립니다.</span>
              <button className="btn btn-primary" onClick={scrollToNewWork}>첫 작품 시작하기</button>
            </div>
          ) : (
            <div className="project-grid">
              {projects.map((project) => {
                const owner = !project.role || project.role === "owner";
                const role = roleLabel(project.role);
                return (
                  <article key={project.id} className="project-card">
                    <button type="button" className="project-card-main" onClick={() => onContinue(project)}>
                      <span className="project-card-title">{project.title || "제목 없음"}</span>
                      <span className="project-card-meta">
                        {project.genre && project.genre !== "장르 미분류" && <span>{project.genre}</span>}
                        <span>{project.manuscriptCount > 0 ? `${project.manuscriptCount}회차` : "회차 없음"}</span>
                        <span>{(project.characterCount || 0).toLocaleString("ko-KR")}자</span>
                      </span>
                      {project.recentChapterTitle && (
                        <span className="project-card-recent">최근: {project.recentChapterTitle}</span>
                      )}
                    </button>
                    <div className="project-card-flags">
                      {(project.pendingCanonCount || 0) > 0 && <span className="badge badge-warn">확인할 설정 {project.pendingCanonCount}</span>}
                      {(project.revalidationCount || 0) > 0 && <span className="badge badge-warn">재확인 {project.revalidationCount}</span>}
                      {role && <span className="badge">{role}</span>}
                    </div>
                    <footer className="project-card-foot">
                      <span className="project-card-date">{formatUpdatedAt(project.updatedAt)}</span>
                      <div className="project-card-actions">
                        <button type="button" className="btn btn-sm btn-primary" onClick={() => onContinue(project)}>{FE15.continueWriting}</button>
                        <Menu
                          ariaLabel={`${project.title || "작품"} 더보기`}
                          triggerClassName="icon-command"
                          items={[
                            { label: "첫 회차부터 열기", icon: "file", onSelect: () => onOpen(project.id) },
                            ...(owner ? [
                              { separator: true as const },
                              { label: "백업 파일로 덮어쓰기…", icon: "upload" as const, onSelect: () => pickOverwrite(project), disabled: !!busy },
                              { label: FE15.archive, icon: "archive" as const, danger: true, onSelect: () => void confirmArchive(project), disabled: !!busy },
                            ] : []),
                          ]}
                        >
                          <Icon name="more" />
                        </Menu>
                      </div>
                    </footer>
                  </article>
                );
              })}
            </div>
          )}
          <input
            ref={overwriteInputRef}
            type="file"
            accept="application/json,.json"
            hidden
            aria-label="덮어쓸 백업 파일"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void onOverwriteFile(file);
            }}
          />
        </section>

        <section className="projects-section new-work" ref={newWorkRef} aria-labelledby="new-project-heading">
          <div className="projects-section-head">
            <h2 id="new-project-heading">새 작품 시작</h2>
            <div className="segmented-control entry-tabs" role="tablist" aria-label="작품 시작 방식">
              <button
                id="manuscript-tab"
                role="tab"
                aria-controls="manuscript-panel"
                aria-selected={entry === "manuscript"}
                onClick={() => setEntry("manuscript")}
              >
                내 원고로 시작
              </button>
              <button
                id="idea-tab"
                role="tab"
                aria-controls="idea-panel"
                aria-selected={entry === "idea"}
                onClick={() => setEntry("idea")}
              >
                한 줄 아이디어로 시작
              </button>
            </div>
          </div>

          {entry === "manuscript" ? (
            <div className="new-work-card" id="manuscript-panel" role="tabpanel" aria-labelledby="manuscript-tab">
              <div className="new-work-source">
                <div className="field-group new-work-paste">
                  <label className="label" htmlFor="manuscript-paste">원고 붙여넣기</label>
                  <textarea
                    id="manuscript-paste"
                    className="field"
                    value={manuscript}
                    onChange={(e) => { setManuscript(e.target.value); clearFiles(); }}
                    placeholder="이미 쓴 원고를 그대로 붙여넣으세요. 여러 화가 이어져 있으면 회차로 나눕니다."
                    aria-label="원고 붙여넣기"
                    disabled={hasFiles}
                  />
                </div>
                <div className="new-work-or" aria-hidden="true"><span>또는</span></div>
                <FileDropzone
                  inputRef={manuscriptFileRef}
                  onFile={(file) => void chooseFile(file)}
                  onFiles={(files) => void chooseFiles(files)}
                  multiple
                  onReject={(message) => { setPreviewState("error"); setPreviewError(`원고 ${message}`); }}
                  state={previewState}
                  title="원고 파일 가져오기"
                  detail="TXT · Markdown · Word · PDF · HWPX. 최대 50개, 파일명 순서대로 회차가 됩니다."
                  disabled={!!busy}
                >
                  {preview && (
                    <div className="file-preview">
                      <b>{manuscriptFiles.length > 1 ? `${manuscriptFiles.length}개 파일` : preview.filename}</b>
                      <span>
                        {manuscriptFiles.length > 1
                          ? `전체 ${(manuscriptFiles.reduce((sum, file) => sum + file.size, 0) / 1024 / 1024).toFixed(1)}MB`
                          : `${preview.characterCount.toLocaleString("ko-KR")}자${preview.chapterCount && preview.chapterCount > 1 ? ` · ${preview.chapterCount}개 회차로 나눔` : ""}`}
                      </span>
                      {preview.warnings.map((warning) => <span key={warning} className="file-preview-warn">{warning}</span>)}
                      <button type="button" className="text-command" onClick={clearFiles}>다른 파일 고르기</button>
                    </div>
                  )}
                  {previewError && <div className="inline-error" role="alert">{previewError}</div>}
                </FileDropzone>
              </div>

              {manuscriptFiles.length > 1 && (
                <ol className="selected-files" aria-label="가져올 회차 순서">
                  {manuscriptFiles.map((file, index) => (
                    <li key={`${file.name}-${file.lastModified}`}>
                      <span className="selected-file-name"><b>{index + 1}</b>{file.name}</span>
                      <span className="selected-file-move">
                        <button type="button" className="icon-command" aria-label={`${file.name} 위로`} onClick={() => moveStartFile(index, -1)} disabled={index === 0}>↑</button>
                        <button type="button" className="icon-command" aria-label={`${file.name} 아래로`} onClick={() => moveStartFile(index, 1)} disabled={index === manuscriptFiles.length - 1}>↓</button>
                      </span>
                    </li>
                  ))}
                </ol>
              )}

              <div className="grid-2 new-work-titles">
                <div className="field-group">
                  <label className="label" htmlFor="new-work-title">작품 제목 <span className="suggestion-note">비워 두면 원고에서 제안</span></label>
                  <input id="new-work-title" className="field" value={manuscriptTitle} onChange={(e) => { titleTouched.current = true; setManuscriptTitle(e.target.value); }} placeholder="예: 비 오는 항구의 지도" />
                </div>
                <div className="field-group">
                  <label className="label" htmlFor="new-work-chapter">{manuscriptFiles.length > 1 ? "회차 제목" : "첫 회차 제목"}</label>
                  <input
                    id="new-work-chapter"
                    className="field"
                    value={manuscriptFiles.length > 1 ? `파일마다 제목을 제안합니다` : chapterTitle}
                    onChange={(e) => { chapterTitleTouched.current = true; setChapterTitle(e.target.value); }}
                    placeholder="1화"
                    readOnly={manuscriptFiles.length > 1}
                  />
                </div>
              </div>

              <div className="new-work-foot">
                <span className="new-work-hint">
                  {busy && uploadProgress.total
                    ? `${uploadProgress.done}/${uploadProgress.total} 업로드됨`
                    : manuscriptFiles.length > 1
                      ? "저장한 뒤 원할 때 전체 분석을 시작할 수 있습니다."
                      : "원고는 저장만 합니다. 설정 분석은 작업실에서 직접 시작합니다."}
                </span>
                <button className="btn btn-primary btn-lg" onClick={submitManuscript} disabled={!canSubmitManuscript}>
                  {busy ? <span className="spinner" /> : manuscriptFiles.length > 1 ? `${manuscriptFiles.length}개 원고 가져오기` : "원고 작업실 열기"}
                </button>
              </div>
            </div>
          ) : (
            <div className="new-work-card" id="idea-panel" role="tabpanel" aria-labelledby="idea-tab">
              <div className="field-group">
                <label className="label" htmlFor="idea-topic">어떤 이야기를 쓰고 싶나요?</label>
                <div className="starter">
                  <input
                    id="idea-topic"
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && submit()}
                    placeholder="예: 밤마다 문이 바뀌는 기록관"
                    aria-label="프로젝트 아이디어"
                  />
                  <button className="btn btn-primary" onClick={submit} disabled={!!busy || topic.trim().length < 2}>{busy ? <span className="spinner" /> : "기획 초안 만들기"}</button>
                </div>
              </div>
              <div className="idea-examples" aria-label="아이디어 예시">
                <span className="muted">예시</span>
                {EXAMPLES.map((ex) => <button key={ex} type="button" className="chip chip-button" onClick={() => setTopic(ex)}>{ex}</button>)}
              </div>
              <p className="new-work-hint">AI가 장르·인물·회차 씨앗을 제안합니다. 설정은 작가가 확인하기 전까지 후보로만 남습니다.</p>
            </div>
          )}
        </section>

        <section className="projects-section backup-section" aria-labelledby="backup-heading">
          <div className="backup-row">
            <div>
              <h2 id="backup-heading">백업 파일로 복원</h2>
              <p className="muted">작업실의 투고 자료 만들기 › 전체 백업으로 받은 .json 파일로 새 작품을 만듭니다. 로그인 정보가 들어 있는 파일은 거부합니다.</p>
            </div>
            <label className="btn">
              <Icon name="upload" />
              백업 파일 선택
              <input
                type="file"
                accept="application/json,.json"
                hidden
                data-testid="backup-upload"
                aria-label="백업 파일 올리기"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) void restoreBackupFile(file);
                }}
              />
            </label>
          </div>
        </section>

        {archived.length > 0 && (
          <details className="projects-section archived-section">
            <summary>
              <h2>보관한 작품 <span className="count">{archived.length}</span></h2>
              <span className="muted">30일 안에 되돌릴 수 있습니다</span>
              <Icon name="chevron-down" />
            </summary>
            <ul className="archived-list">
              {archived.map((project) => (
                <li key={project.id}>
                  <span className="archived-title">{project.title || "제목 없음"}</span>
                  <button type="button" className="btn btn-sm" onClick={() => onRestore(project.id)} disabled={!!busy}>{FE15.restore}</button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </main>
    </div>
  );
}
