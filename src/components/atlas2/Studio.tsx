"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
import { PENDING_INBOX_LABEL, pendingCanonCount, revalidationCanonCount, applyStudioTheme, parseStudioTheme, STUDIO_THEME_KEY, STUDIO_TIP_KEY, type StudioTheme, FE15 } from "@/lib/atlas2/studio-copy";
import { mergeLoadedChapter, mergeProjectMetadata } from "@/lib/atlas2/project-view";
import { shouldAutoSuggestOverview } from "@/lib/atlas2/overview-status";
import { chapterDeleteImpact } from "@/lib/atlas2/source-lifecycle";
import { writeLastStudio } from "@/lib/atlas2/last-studio";
import { AccessGate, NetworkErrorGate, SessionGate } from "./AccessGate";
import { ChapterList } from "./ChapterList";
import { ThemeToggle } from "./ThemeToggle";
import { Dock, DockTabs, ExportDialog, SourcesDialog } from "./Dock";
import { InboxOverlay } from "./InboxOverlay";
import { ManuscriptEditor, type LiveDraft } from "./ManuscriptEditor";
import { MembersDialog } from "./MembersDialog";
import { ActivityDialog } from "./ActivityDialog";
import { useAtlasSession } from "./useAtlasSession";

export function Studio() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const session = useAtlasSession();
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
  const [workMenu, setWorkMenu] = useState(false);
  const [chapterMenu, setChapterMenu] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [highlightExcerpt, setHighlightExcerpt] = useState<string | null>(null);
  const [highlightHint, setHighlightHint] = useState<{ start?: number; end?: number; chapterId?: string } | null>(null);
  const [theme, setTheme] = useState<StudioTheme>("light");
  const [showTip, setShowTip] = useState(false);
  const [isDesktop, setIsDesktop] = useState<boolean | null>(null);
  const [coarsePointer, setCoarsePointer] = useState(false);
  const overviewKickRef = useRef<string | null>(null);
  const overviewDirtyRef = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const flash = useCallback((msg: string, err = false) => {
    setToast({ msg, err });
    window.setTimeout(() => setToast(null), 3200);
  }, []);

  const commitProject = useCallback((incoming: Project) => {
    setProject((current) => mergeProjectMetadata(current, incoming));
  }, []);

  useEffect(() => {
    const nextTheme = parseStudioTheme(window.localStorage.getItem(STUDIO_THEME_KEY));
    setTheme(nextTheme);
    applyStudioTheme(nextTheme);
    setShowTip(window.localStorage.getItem(STUDIO_TIP_KEY) !== "1");
    const desktop = window.matchMedia("(min-width: 860px)");
    const coarse = window.matchMedia("(pointer: coarse)");
    const sync = () => {
      setIsDesktop(desktop.matches);
      setCoarsePointer(coarse.matches);
    };
    sync();
    desktop.addEventListener("change", sync);
    coarse.addEventListener("change", sync);
    return () => {
      desktop.removeEventListener("change", sync);
      coarse.removeEventListener("change", sync);
    };
  }, []);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const measure = () => {
      const topbar = root.querySelector(".studio-topbar");
      const tabs = root.querySelector(".studio-dock-tabs");
      const height = (topbar?.getBoundingClientRect().height || 0) + (tabs?.getBoundingClientRect().height || 0);
      root.style.setProperty("--studio-chrome-h", `${Math.round(height)}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [project, workMenu, chapterMenu, search.focus]);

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

  useEffect(() => {
    if (!search.panel) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (search.panel === "overview" && overviewDirtyRef.current) {
        if (!window.confirm("저장하지 않은 개요가 있습니다. 닫을까요?")) return;
      }
      const pushed = window.sessionStorage.getItem(`atlas-dock-${projectId}`) === "1";
      window.sessionStorage.removeItem(`atlas-dock-${projectId}`);
      if (pushed) router.back();
      else go({ search: { panel: null } }, "replace");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [go, projectId, router, search.panel]);

  useEffect(() => {
    if (!workMenu && !chapterMenu) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (target?.closest(".studio-popover, .chapter-switcher, [aria-expanded='true']")) return;
      setWorkMenu(false);
      setChapterMenu(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setWorkMenu(false);
      setChapterMenu(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [chapterMenu, workMenu]);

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
        let next = {
          ...meta,
          candidates,
          sources,
          reviews,
          answers,
        };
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

  const applyTheme = (value: StudioTheme) => {
    setTheme(value);
    window.localStorage.setItem(STUDIO_THEME_KEY, value);
    applyStudioTheme(value);
  };

  if (session.authMode === "loading") return <div className="studio-boot" />;
  if (session.authMode === "error") return <NetworkErrorGate onRetry={session.retryHealth} />;
  if (!session.canAccess) return session.authMode === "session" ? <SessionGate /> : <AccessGate onUnlock={session.unlock} error={session.betaError} />;
  if (loadError) {
    return (
      <div className="studio-boot">
        <p>{loadError}</p>
        <button className="btn" onClick={() => router.push("/" as Route)}>홈으로</button>
      </div>
    );
  }
  if (!project) return <div className="studio-boot">작품을 여는 중</div>;

  const readOnly = projectRole === "viewer";
  const pending = pendingCanonCount(project.candidates);
  const revalidation = revalidationCanonCount(project.candidates);
  const activeChapter = project.manuscripts.find((chapter) => chapter.id === requestedChapterId && !chapter.deletedAt)
    || project.manuscripts.find((chapter) => !chapter.deletedAt)
    || null;
  const focus = search.focus;
  const showList = isDesktop === true && !focus;
  const showDock = !focus;
  const showDockSheet = showDock && Boolean(search.panel);

  const setPanel = (panel: DockPanel | null) => {
    setWorkMenu(false);
    setChapterMenu(false);
    if (search.panel === "overview" && panel !== "overview" && overviewDirtyRef.current) {
      if (!window.confirm("저장하지 않은 개요가 있습니다. 닫을까요?")) return;
    }
    if (!panel && search.panel) {
      const pushed = window.sessionStorage.getItem(`atlas-dock-${projectId}`) === "1";
      window.sessionStorage.removeItem(`atlas-dock-${projectId}`);
      if (pushed) {
        router.back();
        return;
      }
      go({ search: { panel: null } }, "replace");
      return;
    }
    const opening = !search.panel && Boolean(panel);
    if (opening) window.sessionStorage.setItem(`atlas-dock-${projectId}`, "1");
    go({ search: { panel } }, opening ? "push" : "replace");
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
  const addChapter = async () => {
    try {
      const response = await client.createChapter(project.id);
      setProject(mergeLoadedChapter(mergeProjectMetadata(project, response.project), response.chapter, true));
      go({ chapterId: response.chapter.id }, "push");
    } catch (error) {
      flash((error as Error).message, true);
    }
  };

  return (
    <div className="studio-root" ref={rootRef} data-theme={theme} data-focus={focus ? "1" : "0"}>
      <header className="studio-topbar">
        <button className="wordmark wordmark-button" onClick={goProjects} title={FE15.myWorks}>
          <span className="mark">ATL<b>A</b>S</span>
        </button>
        <div className="studio-title">
          <strong>{project.title}</strong>
          <button className="chapter-switcher" aria-expanded={chapterMenu} onClick={() => setChapterMenu((value) => !value)}>
            {activeChapter?.title || "회차"} ▾
          </button>
        </div>
        <div className="studio-topbar-actions">
          {pending > 0 && (
            <button className="inbox-badge" onClick={() => setInbox(true)}>
              {PENDING_INBOX_LABEL} {pending}
            </button>
          )}
          {revalidation > 0 && (
            <span className="inbox-badge inbox-badge-warn">재확인 필요 {revalidation}</span>
          )}
          {!session.meta?.llm && <span className="chip local"><span className="dot" />{FE15.ruleBased}</span>}
          <ThemeToggle theme={theme} onThemeChange={applyTheme} />
          <button className={`btn btn-sm ${focus ? "btn-primary" : "btn-ghost"}`} onClick={toggleFocus}>{focus ? "집중 끄기" : "집중"}</button>
          <button className="btn btn-sm" aria-expanded={workMenu} onClick={() => setWorkMenu((value) => !value)}>작품 메뉴</button>
        </div>
      </header>

      {showDock && (
        <DockTabs panel={search.panel} onPanel={setPanel} />
      )}

      {chapterMenu && (
        <div className="studio-popover">
          <ChapterList
            project={project}
            activeId={requestedChapterId || ""}
            readOnly={readOnly}
            onSelect={(id) => { go({ chapterId: id }, "push"); setChapterMenu(false); }}
            onAdd={() => { void addChapter(); setChapterMenu(false); }}
            flash={flash}
            setProject={commitProject}
            onOpenInbox={() => setInbox(true)}
            onDeleted={(chapterId) => { go({ chapterId }, "push"); setChapterMenu(false); }}
          />
        </div>
      )}

      {workMenu && (
        <div className="studio-popover work-menu" role="menu">
          <button onClick={() => { setSourcesOpen(true); setWorkMenu(false); }}>{FE15.addNote}</button>
          <button onClick={() => { setExportOpen(true); setWorkMenu(false); }}>{FE15.submissionPack}</button>
          <button onClick={() => { setMembersOpen(true); setWorkMenu(false); }}>{FE15.membersSoon}</button>
          <button onClick={() => { setActivityOpen(true); setWorkMenu(false); }}>{FE15.activity}</button>
          <button onClick={() => { setTrashOpen(true); setWorkMenu(false); }}>{FE15.trash}</button>
          <button onClick={() => applyTheme(theme === "light" ? "dark" : "light")}>{theme === "light" ? "어두운 화면" : "밝은 화면"}</button>
          <button onClick={goProjects}>다른 작품</button>
          <a href="/intro" className="work-menu-link">{FE15.productIntro}</a>
          {session.authMode === "beta-token" && <button onClick={() => { session.lock(); goProjects(); }}>접근 종료</button>}
          {session.sessionUser && <button onClick={() => void fetch("/api/auth/logout", { method: "POST" }).then(() => window.location.assign("/projects"))}>로그아웃</button>}
        </div>
      )}

      <div className="studio-main">
        {showDockSheet && search.panel && (
          <div className="studio-dock-overlay">
            <button type="button" className="studio-dock-scrim" aria-label="곁창 닫기" onClick={() => setPanel(null)} />
            <Dock
              project={project}
              setProject={commitProject}
              panel={search.panel}
              onPanel={setPanel}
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
            />
          </div>
        )}
        <div className={`studio-body ${showList ? "has-list" : ""}`}>
          {showList && (
            <ChapterList
              project={project}
              activeId={requestedChapterId || ""}
              readOnly={readOnly}
              onSelect={(id) => go({ chapterId: id }, "push")}
              onAdd={() => void addChapter()}
              flash={flash}
              setProject={commitProject}
              onOpenInbox={() => setInbox(true)}
              onDeleted={(chapterId) => go({ chapterId }, "push")}
            />
          )}
          <div className="manuscript-workspace manuscript-workspace-v2">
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
            />
          </div>
        </div>
      </div>

      {search.inbox && (
        <InboxOverlay
          project={project}
          setProject={commitProject}
          flash={flash}
          presentation={coarsePointer || isDesktop === false ? "deck" : "sheet"}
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
        <div className="studio-dialog" role="dialog" aria-labelledby="trash-title">
          <div className="studio-dialog-card">
            <div className="content-toolbar">
              <h2 id="trash-title">{FE15.trash}</h2>
              <button className="btn btn-sm btn-ghost" onClick={() => setTrashOpen(false)}>닫기</button>
            </div>
            {project.manuscripts.filter((chapter) => chapter.deletedAt).length === 0
              ? <p className="empty-note">삭제한 회차가 없습니다.</p>
              : project.manuscripts.filter((chapter) => chapter.deletedAt).map((chapter) => (
                <div className="bible-item" key={chapter.id}>
                  <div className="t">{chapter.title}</div>
                  {!readOnly && (
                    <>
                    <button className="btn btn-sm" onClick={() => void client.restoreChapter(project.id, chapter.id).then((response) => { setProject(mergeProjectMetadata(project, response.project)); flash("회차를 되돌렸습니다."); }).catch((error) => flash(error.message, true))}>되돌리기</button>
                    <button className="btn btn-sm btn-ghost" data-testid="permanent-delete-chapter" onClick={() => {
                      const impact = chapterDeleteImpact(project, chapter.id);
                      if (!window.confirm(`영구 삭제하면 복구할 수 없습니다. 분석본 ${impact.sourceCount}개, 설정 ${impact.canonCount}개가 영향받습니다. 계속할까요?`)) return;
                      if (!window.confirm("한 번 더 확인합니다. 이 회차를 영구 삭제할까요?")) return;
                      void client.deleteChapter(project.id, chapter.id, { permanent: true }).then((response) => {
                        setProject(mergeProjectMetadata(project, response.project));
                        flash("회차를 영구 삭제했습니다.");
                      }).catch((error) => flash(error.message, true));
                    }}>영구 삭제</button>
                    </>
                  )}
                </div>
              ))}
          </div>
        </div>
      )}
      {toast && <div className={`toast ${toast.err ? "err" : ""}`}>{toast.msg}</div>}
    </div>
  );
}
