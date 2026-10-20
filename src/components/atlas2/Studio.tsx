"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { Route } from "next";
import { client, collectCursorPages } from "./client";
import type { Project } from "@/lib/atlas2/types";
import {
  mergeStudioSearch,
  parseStudioSearch,
  resolveStudioChapterId,
  studioHref,
  type DockPanel,
  type StudioSearch,
} from "@/lib/atlas2/studio-url";
import { PENDING_INBOX_LABEL, pendingCanonCount, revalidationCanonCount, STUDIO_TIP_KEY, type StudioTheme, FE15 } from "@/lib/atlas2/studio-copy";
import { mergeLoadedChapter, mergeProjectMetadata } from "@/lib/atlas2/project-view";
import { shouldAutoSuggestOverview } from "@/lib/atlas2/overview-status";
import { chapterDeleteImpact } from "@/lib/atlas2/source-lifecycle";
import { writeLastStudio } from "@/lib/atlas2/last-studio";
import { AccessGate, NetworkErrorGate, SessionGate } from "./AccessGate";
import { ThemeToggle, readDocumentTheme, writeTheme } from "./ThemeToggle";
import { Dock, ExportDialog, SourcesDialog, type AssistantPanel } from "./Dock";
import { ChapterList } from "./ChapterList";
import { InboxOverlay } from "./InboxOverlay";
import { ManuscriptEditor, type LiveDraft, type WritingChrome } from "./ManuscriptEditor";
import type { AssistSession } from "./AssistResultPanel";
import { MembersDialog } from "./MembersDialog";
import { ActivityDialog } from "./ActivityDialog";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { Menu, type MenuEntry } from "./Menu";
import { useConfirm } from "./Confirm";
import { useAtlasSession } from "./useAtlasSession";
import { openFeedback, openPrivacySettings } from "./AnalyticsRoot";

const SIDEBAR_KEY = "atlas-studio-sidebar";
const DESKTOP_QUERY = "(min-width: 860px)";
const WIDE_QUERY = "(min-width: 1280px)";

function matches(query: string) {
  return typeof window !== "undefined" && window.matchMedia(query).matches;
}

export function Studio() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const session = useAtlasSession();
  const confirm = useConfirm();
  const pathParts = pathname.split("/").filter(Boolean);
  const projectId = pathParts[1] || "";
  const requestedChapterId = pathParts[2] || null;
  const search = useMemo(() => parseStudioSearch(searchParams), [searchParams]);

  const [project, setProject] = useState<Project | null>(null);
  const [projectRole, setProjectRole] = useState<"viewer" | "writer" | "owner">("owner");
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; err?: boolean } | null>(null);
  const [loadError, setLoadError] = useState("");
  const [draft, setDraft] = useState<LiveDraft | null>(null);
  const [writingChrome, setWritingChrome] = useState<WritingChrome | null>(null);
  const [assistSession, setAssistSession] = useState<AssistSession | null>(null);
  const [trashOpen, setTrashOpen] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [highlightExcerpt, setHighlightExcerpt] = useState<string | null>(null);
  const [highlightHint, setHighlightHint] = useState<{ start?: number; end?: number; chapterId?: string } | null>(null);
  const [theme, setTheme] = useState<StudioTheme>("light");
  const [showTip, setShowTip] = useState(false);
  const [isDesktop, setIsDesktop] = useState(() => matches(DESKTOP_QUERY));
  const [isWide, setIsWide] = useState(() => matches(WIDE_QUERY));
  const [coarsePointer, setCoarsePointer] = useState(false);
  const [sidebarPinned, setSidebarPinned] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const overviewKickRef = useRef<string | null>(null);
  const overviewDirtyRef = useRef(false);
  const lastPanelRef = useRef<AssistantPanel>("canon");
  const toastTimerRef = useRef(0);

  const flash = useCallback((msg: string, err = false) => {
    window.clearTimeout(toastTimerRef.current);
    setToast({ msg, err });
    toastTimerRef.current = window.setTimeout(() => setToast(null), err ? 5200 : 3200);
  }, []);

  const commitProject = useCallback((incoming: Project) => {
    setProject((current) => mergeProjectMetadata(current, incoming));
  }, []);

  useEffect(() => {
    setTheme(readDocumentTheme());
    setShowTip(window.localStorage.getItem(STUDIO_TIP_KEY) !== "1");
    setSidebarPinned(window.localStorage.getItem(SIDEBAR_KEY) !== "0");
    const desktop = window.matchMedia(DESKTOP_QUERY);
    const wide = window.matchMedia(WIDE_QUERY);
    const coarse = window.matchMedia("(pointer: coarse)");
    const sync = () => {
      setIsDesktop(desktop.matches);
      setIsWide(wide.matches);
      setCoarsePointer(coarse.matches);
    };
    sync();
    desktop.addEventListener("change", sync);
    wide.addEventListener("change", sync);
    coarse.addEventListener("change", sync);
    return () => {
      desktop.removeEventListener("change", sync);
      wide.removeEventListener("change", sync);
      coarse.removeEventListener("change", sync);
    };
  }, []);

  const go = useCallback((
    next: { chapterId?: string | null; search?: Partial<StudioSearch> },
    mode: "push" | "replace" = "replace"
  ) => {
    const chapterId = next.chapterId === undefined ? requestedChapterId : next.chapterId;
    const merged = next.search ? mergeStudioSearch(search, next.search) : search;
    const href = studioHref(projectId, chapterId, merged) as Route;
    if (mode === "push") router.push(href);
    else router.replace(href);
  }, [projectId, requestedChapterId, router, search]);

  const confirmDiscardOverview = useCallback(async () => {
    if (!overviewDirtyRef.current) return true;
    return confirm({
      title: "저장하지 않은 개요가 있습니다",
      body: "지금 닫으면 고친 내용이 사라집니다. 닫을까요?",
      confirmLabel: "저장하지 않고 닫기",
      cancelLabel: "계속 고치기",
      danger: true,
    });
  }, [confirm]);

  const closePanel = useCallback(() => {
    const pushed = window.sessionStorage.getItem(`atlas-dock-${projectId}`) === "1";
    window.sessionStorage.removeItem(`atlas-dock-${projectId}`);
    if (pushed) router.back();
    else go({ search: { panel: null } }, "replace");
  }, [go, projectId, router]);

  // `?panel=chapters` (older links) opens the sidebar instead of a dock tab.
  useEffect(() => {
    if (search.panel !== "chapters") return;
    if (matches(WIDE_QUERY)) {
      setSidebarPinned(true);
      window.localStorage.setItem(SIDEBAR_KEY, "1");
    } else {
      setDrawerOpen(true);
    }
    go({ search: { panel: null } }, "replace");
  }, [go, search.panel]);

  useEffect(() => {
    if (!search.panel || search.panel === "chapters") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (search.panel === "overview" && overviewDirtyRef.current) {
        void confirmDiscardOverview().then((ok) => { if (ok) closePanel(); });
        return;
      }
      closePanel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closePanel, confirmDiscardOverview, search.panel]);

  useEffect(() => {
    if (!session.canAccess) return;
    let cancelled = false;
    setLoadError("");
    void (async () => {
      try {
        const { project: meta, role } = await client.getProject(projectId);
        if (cancelled) return;
        setProjectRole(role || "owner");
        const chapterId = resolveStudioChapterId(meta.manuscripts, requestedChapterId);
        const [chapterRes, candidates, sources, reviews, answers] = await Promise.all([
          chapterId ? client.getChapter(projectId, chapterId) : Promise.resolve(null),
          collectCursorPages((cursor) => client.listCanon(projectId, { cursor })),
          collectCursorPages((cursor) => client.listSources(projectId, { cursor }), 200),
          collectCursorPages((cursor) => client.listReviews(projectId, cursor), 80),
          collectCursorPages((cursor) => client.listAnswers(projectId, { cursor }), 80),
        ]);
        if (cancelled) return;
        let next = { ...meta, candidates, sources, reviews, answers };
        if (chapterRes?.chapter) next = mergeLoadedChapter(next, chapterRes.chapter, true);
        setProject(next);
      } catch (error) {
        if (!cancelled) setLoadError((error as Error).message || "작품을 열 수 없습니다.");
      }
    })();
    return () => { cancelled = true; };
    // Initial studio load is per project. Chapter switches fetch a single body below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, session.canAccess]);

  useEffect(() => {
    if (!project || !requestedChapterId) return;
    const current = project.manuscripts.find((chapter) => chapter.id === requestedChapterId);
    if (current && typeof current.content === "string") return;
    let cancelled = false;
    void client.getChapter(project.id, requestedChapterId)
      .then(({ chapter }) => {
        if (!cancelled) setProject((prev) => prev ? mergeLoadedChapter(prev, chapter, true) : prev);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [project, requestedChapterId]);

  useEffect(() => {
    if (!project) return;
    const resolved = resolveStudioChapterId(project.manuscripts, requestedChapterId);
    if (resolved !== requestedChapterId) {
      router.replace(studioHref(projectId, resolved, search) as Route);
    }
    writeLastStudio({ projectId: project.id, chapterId: resolved });
  }, [project, projectId, requestedChapterId, router, search]);

  useEffect(() => {
    if (!project || projectRole === "viewer") return;
    if (!shouldAutoSuggestOverview(project)) return;
    if (overviewKickRef.current === project.id) return;
    overviewKickRef.current = project.id;
    setProject((current) => current ? { ...current, overviewStatus: "generating" } : current);
    void client.suggestOverview(project.id)
      .then((response) => {
        if (response.retryable) overviewKickRef.current = null;
        setProject((current) => mergeProjectMetadata(current, response.project));
      })
      .catch(() => setProject((current) => current ? { ...current, overviewStatus: "failed" } : current));
  }, [project, projectRole]);

  useEffect(() => {
    if (!project || projectRole === "viewer") return;
    if (project.manuscripts.length > 0) return;
    const id = project.id;
    let cancelled = false;
    let timer = 0;
    const tick = async () => {
      try {
        const [{ project: next }, { batches }] = await Promise.all([
          client.getProject(id),
          client.listImportBatches(id),
        ]);
        if (cancelled) return;
        setProject((current) => {
          if (!current) return next;
          if (current.manuscripts.length === next.manuscripts.length
            && current.title === next.title
            && current.updatedAt === next.updatedAt) return current;
          return mergeProjectMetadata(current, next);
        });
        const pending = batches.some((batch) => ["receiving", "queued", "processing"].includes(batch.status));
        if (next.manuscripts.length === 0 && pending) timer = window.setTimeout(() => void tick(), 1500);
      } catch {
        if (!cancelled) timer = window.setTimeout(() => void tick(), 2500);
      }
    };
    timer = window.setTimeout(() => void tick(), 800);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // Poll keys are id and manuscript count. Full `project` would restart on every save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id, project?.manuscripts.length, projectRole]);

  if (session.authMode === "loading") return <div className="studio-boot" />;
  if (session.authMode === "error") return <NetworkErrorGate onRetry={session.retryHealth} />;
  if (!session.canAccess) return session.authMode === "session" ? <SessionGate /> : <AccessGate onUnlock={session.unlock} error={session.betaError} />;
  if (loadError) {
    return (
      <div className="studio-boot">
        <strong>작품을 열 수 없습니다</strong>
        <p>{loadError}</p>
        <button className="btn btn-primary" onClick={() => router.push("/projects" as Route)}>내 작품으로</button>
      </div>
    );
  }
  if (!project) {
    return (
      <div className="studio-boot" aria-busy="true">
        <span className="spinner" />
        작품을 여는 중
      </div>
    );
  }

  const readOnly = projectRole === "viewer";
  const activeChapterId = resolveStudioChapterId(project.manuscripts, requestedChapterId);
  const pending = pendingCanonCount(project.candidates);
  const revalidation = revalidationCanonCount(project.candidates);
  const trashed = project.manuscripts.filter((chapter) => chapter.deletedAt);
  const focus = search.focus;
  const assistantPanel: AssistantPanel | null = search.panel && search.panel !== "chapters" ? search.panel : null;
  const assistantOpen = Boolean(assistantPanel) && !focus;
  const sidebarDocked = isWide && sidebarPinned;
  const sidebarVisible = !focus && (isWide ? sidebarPinned : drawerOpen);

  const setPanel = async (panel: DockPanel | null) => {
    if (panel === "chapters") {
      openSidebar();
      return;
    }
    if (assistantPanel === "overview" && panel !== "overview" && !(await confirmDiscardOverview())) return;
    if (panel) lastPanelRef.current = panel;
    if (!panel) {
      if (search.panel) closePanel();
      return;
    }
    const opening = !search.panel;
    if (opening) window.sessionStorage.setItem(`atlas-dock-${projectId}`, "1");
    if (!isWide) setDrawerOpen(false);
    go({ search: { panel, focus: false } }, opening ? "push" : "replace");
  };
  const toggleAssistant = () => void setPanel(assistantOpen ? null : lastPanelRef.current);
  const openSidebar = () => {
    if (isWide) {
      setSidebarPinned(true);
      window.localStorage.setItem(SIDEBAR_KEY, "1");
    } else {
      setDrawerOpen(true);
    }
    if (focus) go({ search: { focus: false } }, "replace");
  };
  const toggleSidebar = () => {
    if (sidebarVisible) {
      if (isWide) {
        setSidebarPinned(false);
        window.localStorage.setItem(SIDEBAR_KEY, "0");
      } else {
        setDrawerOpen(false);
      }
      return;
    }
    openSidebar();
  };
  const setInbox = (inbox: boolean) => {
    if (!inbox && search.inbox) {
      const pushed = window.sessionStorage.getItem(`atlas-inbox-${projectId}`) === "1";
      window.sessionStorage.removeItem(`atlas-inbox-${projectId}`);
      if (pushed) {
        router.back();
        return;
      }
      go({ search: { inbox: false } }, "replace");
      return;
    }
    if (inbox && !search.inbox) window.sessionStorage.setItem(`atlas-inbox-${projectId}`, "1");
    go({ search: { inbox } }, inbox && !search.inbox ? "push" : "replace");
  };
  const toggleFocus = () => go({ search: { focus: !search.focus } }, "replace");
  const goProjects = () => router.push("/projects" as Route);
  const selectChapter = (id: string) => {
    go({ chapterId: id }, "push");
    if (!isWide) setDrawerOpen(false);
  };
  const addChapter = async () => {
    try {
      const response = await client.createChapter(project.id);
      setProject(mergeLoadedChapter(mergeProjectMetadata(project, response.project), response.chapter, true));
      go({ chapterId: response.chapter.id }, "push");
      if (!isWide) setDrawerOpen(false);
    } catch (error) {
      flash((error as Error).message, true);
    }
  };
  const toggleTheme = () => {
    const next: StudioTheme = theme === "light" ? "dark" : "light";
    writeTheme(next);
    setTheme(next);
  };
  const restoreChapter = (chapterId: string) => {
    void client.restoreChapter(project.id, chapterId)
      .then((response) => {
        setProject(mergeProjectMetadata(project, response.project));
        flash("회차를 되돌렸습니다.");
      })
      .catch((error) => flash(error.message, true));
  };
  const deleteChapterForever = async (chapter: { id: string; title: string }) => {
    const impact = chapterDeleteImpact(project, chapter.id);
    const ok = await confirm({
      title: `"${chapter.title}"을 영구 삭제할까요?`,
      body: `회차 본문이 완전히 지워지고 되돌릴 수 없습니다. 이 회차에서 나온 분석본 ${impact.sourceCount}개와 설정 ${impact.canonCount}개가 근거를 잃습니다.`,
      confirmLabel: "영구 삭제",
      danger: true,
    });
    if (!ok) return;
    void client.deleteChapter(project.id, chapter.id, { permanent: true })
      .then((response) => {
        setProject(mergeProjectMetadata(project, response.project));
        flash("회차를 영구 삭제했습니다.");
      })
      .catch((error) => flash(error.message, true));
  };

  const workMenu: MenuEntry[] = [
    { heading: "작품" },
    { label: "작품 개요", icon: "file", onSelect: () => void setPanel("overview") },
    { label: FE15.addNote, icon: "plus", onSelect: () => setSourcesOpen(true) },
    { label: FE15.submissionPack, icon: "upload", onSelect: () => setExportOpen(true) },
    { separator: true },
    { label: FE15.membersSoon, onSelect: () => setMembersOpen(true) },
    { label: FE15.activity, icon: "history", onSelect: () => setActivityOpen(true) },
    { label: FE15.trash, icon: "archive", hint: trashed.length ? `${trashed.length}` : undefined, onSelect: () => setTrashOpen(true) },
    { separator: true },
    { label: theme === "light" ? "어두운 화면" : "밝은 화면", icon: theme === "light" ? "moon" : "sun", onSelect: toggleTheme },
    { label: focus ? "집중 모드 끄기" : "집중 모드", icon: "focus", onSelect: toggleFocus },
    { separator: true },
    { label: "내 작품으로", icon: "chevron-left", onSelect: goProjects },
    { label: FE15.productIntro, onSelect: () => router.push("/intro" as Route) },
    { label: "의견 보내기", testId: "menu-feedback", onSelect: () => openFeedback() },
    { label: "개인정보·수집 설정", onSelect: () => openPrivacySettings() },
    ...(session.authMode === "beta-token" ? [{ label: "접근 종료", onSelect: () => { session.lock(); goProjects(); } }] : []),
    ...(session.sessionUser ? [{ label: "로그아웃", onSelect: () => void fetch("/api/auth/logout", { method: "POST" }).then(() => window.location.assign("/projects")) }] : []),
  ];

  return (
    <div
      className="studio-root"
      data-focus={focus ? "1" : "0"}
      data-sidebar={sidebarVisible ? (sidebarDocked ? "docked" : "drawer") : "closed"}
      data-assistant={assistantOpen ? "open" : "closed"}
    >
      <header className="studio-topbar">
        <div className="studio-topbar-lead">
          <button
            type="button"
            className="icon-command"
            data-testid="studio-sidebar-toggle"
            aria-label={sidebarVisible ? "회차 목록 닫기" : "회차 목록 열기"}
            title={sidebarVisible ? "회차 목록 닫기" : "회차 목록 열기"}
            aria-expanded={sidebarVisible}
            aria-controls="studio-sidebar"
            onClick={toggleSidebar}
          >
            <Icon name="sidebar" />
          </button>
          <button type="button" className="wordmark wordmark-button" onClick={goProjects} title={`${FE15.myWorks}으로`} aria-label={`${FE15.myWorks}으로`}>
            <span className="mark">ATL<b>A</b>S</span>
          </button>
        </div>
        <div className="studio-title">
          <button type="button" className="studio-project-title" onClick={() => void setPanel("overview")} title="작품 개요 열기">
            {project.title || "제목 없음"}
          </button>
          {writingChrome?.hasChapter ? (
            <>
              <span className="studio-title-sep" aria-hidden="true">/</span>
              <input
                className="chapter-title-input"
                value={writingChrome.title}
                onChange={(event) => writingChrome.setTitle(event.target.value)}
                aria-label="회차 제목"
                placeholder="회차 제목"
                readOnly={writingChrome.readOnly}
                size={Math.max(2, Math.min(28, writingChrome.title.length + 1))}
              />
              <span className={`save-state save-indicator-v2 ${writingChrome.saveState}`} role="status" aria-live="polite">{writingChrome.saveLabel}</span>
            </>
          ) : null}
          {readOnly && <span className="badge">보기 전용</span>}
        </div>
        <div className="studio-topbar-actions">
          {pending > 0 && (
            <button type="button" className="inbox-badge" onClick={() => setInbox(true)} aria-label={`${PENDING_INBOX_LABEL} ${pending}개 확인하기`}>
              <Icon name="inbox" />
              <span className="inbox-badge-label">{PENDING_INBOX_LABEL}</span>
              <b>{pending}</b>
            </button>
          )}
          {revalidation > 0 && (
            <button type="button" className="inbox-badge inbox-badge-warn" onClick={() => void setPanel("canon")}>재확인 필요 {revalidation}</button>
          )}
          {!session.meta?.llm && (
            <span className="chip local" title="AI 키가 연결되지 않아 규칙 기반으로 분석합니다"><span className="dot" />{FE15.ruleBased}</span>
          )}
          <button
            type="button"
            className="btn btn-sm studio-assistant-toggle"
            data-testid="studio-side-panel"
            aria-label={FE15.sidePanel}
            aria-expanded={assistantOpen}
            aria-controls="studio-assistant"
            onClick={toggleAssistant}
          >
            <Icon name="panel-right" />
            <span>{FE15.sidePanel}</span>
          </button>
          <button
            type="button"
            className="icon-command studio-focus-toggle"
            aria-pressed={focus}
            aria-label={focus ? "집중 모드 끄기" : "집중 모드"}
            title={focus ? "집중 모드 끄기" : "집중 모드: 원고만 보기"}
            onClick={toggleFocus}
          >
            <Icon name="focus" />
          </button>
          <ThemeToggle compact theme={theme} onThemeChange={setTheme} className="icon-command studio-theme-toggle" />
          <Menu items={workMenu} ariaLabel="작품 메뉴" triggerClassName="icon-command" title="작품 메뉴">
            <Icon name="more" />
          </Menu>
        </div>
      </header>

      <div className="studio-shell">
        {sidebarVisible && (
          <>
            {!sidebarDocked && <button type="button" className="studio-scrim" aria-label="회차 목록 닫기" onClick={() => setDrawerOpen(false)} />}
            <div className="studio-sidebar" id="studio-sidebar">
              <ChapterList
                project={project}
                activeId={activeChapterId || ""}
                readOnly={readOnly}
                onSelect={selectChapter}
                onAdd={() => void addChapter()}
                flash={flash}
                setProject={commitProject}
                onOpenInbox={() => setInbox(true)}
                onDeleted={(chapterId) => go({ chapterId }, "push")}
                onOpenTrash={() => setTrashOpen(true)}
              />
            </div>
          </>
        )}

        <main className="studio-center">
          <div className="manuscript-workspace">
            <ManuscriptEditor
              project={project}
              setProject={commitProject}
              chapterId={requestedChapterId}
              onChapterChange={(id) => go({ chapterId: id }, "push")}
              onAddChapter={() => void addChapter()}
              busy={busy}
              setBusy={setBusy}
              flash={flash}
              readOnly={readOnly}
              onOpenInbox={() => setInbox(true)}
              onDraftChange={setDraft}
              onWritingChrome={setWritingChrome}
              showTip={showTip && project.manuscripts.every((chapter) => !(typeof chapter.content === "string" ? chapter.content.trim() : chapter.characterCount))}
              onDismissTip={() => { setShowTip(false); window.localStorage.setItem(STUDIO_TIP_KEY, "1"); }}
              highlightExcerpt={highlightExcerpt}
              highlightHint={highlightHint}
              issues={(project.reviews.find((review) => review.chapterId === requestedChapterId) || project.reviews[0])?.issues || []}
              reviewId={(project.reviews.find((review) => review.chapterId === requestedChapterId) || project.reviews[0])?.id}
              onIssueJump={(issue) => {
                setHighlightExcerpt(issue.excerpt?.slice(0, 80) || null);
                setHighlightHint({ start: issue.start, end: issue.end, chapterId: requestedChapterId || undefined });
              }}
              onAssistSession={setAssistSession}
              onOpenAssistPanel={() => void setPanel("assist")}
              onOpenPanel={(panel) => void setPanel(panel)}
            />
          </div>
        </main>

        {assistantOpen && assistantPanel && (
          <>
            {!isDesktop && <button type="button" className="studio-scrim studio-dock-scrim" aria-label={`${FE15.sidePanel} 닫기`} onClick={() => void setPanel(null)} />}
            <div className="studio-assistant" id="studio-assistant">
              <Dock
                project={project}
                setProject={commitProject}
                panel={assistantPanel}
                onPanel={(panel) => void setPanel(panel)}
                onOverviewDirtyChange={(dirty) => { overviewDirtyRef.current = dirty; }}
                busy={busy}
                setBusy={setBusy}
                flash={flash}
                readOnly={readOnly}
                draft={draft}
                onOpenSources={() => setSourcesOpen(true)}
                onJumpToCitation={(citation) => {
                  const source = project.sources.find((item) => item.spans.some((span) => span.id === citation.id) || item.id === citation.id);
                  const chapterId = citation.chapterId || source?.manuscriptChapterId || (citation.id && project.manuscripts.some((chapter) => chapter.id === citation.id) ? citation.id : null);
                  if (chapterId) go({ chapterId }, "push");
                  setHighlightExcerpt(citation.text.slice(0, 80));
                  setHighlightHint({ start: citation.start, end: citation.end, chapterId: chapterId || undefined });
                }}
                assistSession={assistSession}
                onOpenInbox={() => setInbox(true)}
              />
            </div>
          </>
        )}
      </div>

      {search.inbox && (
        <InboxOverlay
          project={project}
          setProject={commitProject}
          flash={flash}
          presentation={coarsePointer || !isDesktop ? "deck" : "sheet"}
          onClose={() => setInbox(false)}
        />
      )}
      {sourcesOpen && (
        <SourcesDialog
          project={project}
          setProject={commitProject}
          busy={busy}
          setBusy={setBusy}
          flash={flash}
          readOnly={readOnly}
          onClose={() => setSourcesOpen(false)}
          onOpenInbox={() => { setSourcesOpen(false); setInbox(true); }}
        />
      )}
      {exportOpen && <ExportDialog project={project} flash={flash} onClose={() => setExportOpen(false)} />}
      {membersOpen && <MembersDialog projectId={project.id} flash={flash} onClose={() => setMembersOpen(false)} />}
      {activityOpen && <ActivityDialog projectId={project.id} flash={flash} onClose={() => setActivityOpen(false)} />}
      {trashOpen && (
        <Dialog
          title={FE15.trash}
          description="삭제한 회차는 여기에 남습니다. 되돌리면 원래 순서로 돌아갑니다."
          onClose={() => setTrashOpen(false)}
        >
          {trashed.length === 0 ? (
            <p className="empty-note">휴지통이 비어 있습니다.</p>
          ) : (
            <ul className="trash-list">
              {trashed.map((chapter) => (
                <li key={chapter.id}>
                  <div className="trash-item-text">
                    <strong>{chapter.title}</strong>
                    <span className="muted">
                      {(typeof chapter.content === "string" ? chapter.content.length : chapter.characterCount || 0).toLocaleString("ko-KR")}자
                      {chapter.deletedAt ? ` · ${new Date(chapter.deletedAt).toLocaleDateString("ko-KR")} 삭제` : ""}
                    </span>
                  </div>
                  {!readOnly && (
                    <div className="btn-row">
                      <button type="button" className="btn btn-sm" onClick={() => restoreChapter(chapter.id)}>되돌리기</button>
                      <button type="button" className="btn btn-sm btn-ghost danger-text" data-testid="permanent-delete-chapter" onClick={() => void deleteChapterForever(chapter)}>영구 삭제</button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Dialog>
      )}
      {toast && <div className={`toast ${toast.err ? "err" : ""}`} role={toast.err ? "alert" : "status"}>{toast.msg}</div>}
    </div>
  );
}
