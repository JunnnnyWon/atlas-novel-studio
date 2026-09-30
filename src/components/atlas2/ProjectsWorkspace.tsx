"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { Route } from "next";
import { client } from "./client";
import type { Project, ProjectSummary } from "@/lib/atlas2/types";
import { continueHref, readLastStudio } from "@/lib/atlas2/last-studio";
import { studioHref } from "@/lib/atlas2/studio-url";
import { FE15 } from "@/lib/atlas2/studio-copy";
import { AccessGate, NetworkErrorGate, SessionGate } from "./AccessGate";
import { ProjectManager } from "./ProjectManager";
import { useAtlasSession } from "./useAtlasSession";

export default function ProjectsWorkspace() {
  const router = useRouter();
  const session = useAtlasSession();
  const { refreshRecents } = session;
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; err?: boolean } | null>(null);
  const [archived, setArchived] = useState<ProjectSummary[]>([]);

  const flash = useCallback((msg: string, err = false) => {
    setToast({ msg, err });
    window.setTimeout(() => setToast(null), 3200);
  }, []);

  const refreshArchived = useCallback(async () => {
    try {
      const response = await client.listProjects(true);
      setArchived(response.projects);
    } catch {
      setArchived([]);
    }
  }, []);

  useEffect(() => {
    if (session.canAccess) void refreshArchived();
  }, [session.canAccess, refreshArchived, session.recents.length]);

  const enterStudio = useCallback((project: Project) => {
    router.push(studioHref(project.id, project.manuscripts[0]?.id ?? null) as Route);
  }, [router]);

  const openProject = useCallback((id: string) => {
    router.push(studioHref(id, null) as Route);
  }, [router]);

  const continueProject = useCallback((project: ProjectSummary) => {
    const last = readLastStudio();
    const href = last?.projectId === project.id
      ? continueHref(last, project.id, project.recentChapterId)
      : continueHref(null, project.id, project.recentChapterId);
    router.push(href as Route);
  }, [router]);

  const start = useCallback(async (topic: string) => {
    setBusy("작품 만드는 중");
    try {
      const res = await client.startProject(topic);
      await refreshRecents();
      flash(res.fallback ? `${FE15.ruleBased}로 초안을 만들었어요` : "AI가 기획 초안을 만들었어요");
      enterStudio(res.project);
    } catch (e) {
      flash((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  }, [enterStudio, flash, refreshRecents]);

  const startFromManuscript = useCallback(async (input: {
    title: string;
    chapterTitle: string;
    content?: string;
    file?: File;
  }) => {
    setBusy("원고 작업실 여는 중");
    try {
      const res = await client.startFromManuscript(input);
      await refreshRecents();
      flash("원고를 저장했어요. 바로 이어서 쓸 수 있습니다.");
      enterStudio(res.project);
    } catch (e) {
      flash((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  }, [enterStudio, flash, refreshRecents]);

  const startFromBatch = useCallback(async (title: string, files: File[], onProgress: (done: number, total: number) => void) => {
    setBusy("파일 검증 중");
    try {
      const res = await client.startFromBatch(title, files, (done, total) => {
        setBusy(`파일 업로드 ${done}/${total}`);
        onProgress(done, total);
      });
      await refreshRecents();
      flash(`${files.length}개 파일을 저장 대기열에 넣었습니다.`);
      enterStudio(res.project);
    } catch (error) {
      flash((error as Error).message, true);
      throw error;
    } finally {
      setBusy(null);
    }
  }, [enterStudio, flash, refreshRecents]);

  const archiveProject = useCallback(async (id: string) => {
    setBusy("보관 중");
    try {
      await client.deleteProject(id);
      await refreshRecents();
      await refreshArchived();
      flash("작품을 보관했습니다. 30일 안에 되돌릴 수 있습니다.");
    } catch (e) {
      flash((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  }, [flash, refreshArchived, refreshRecents]);

  const restoreProject = useCallback(async (id: string) => {
    setBusy("복원 중");
    try {
      await client.unarchiveProject(id);
      await refreshRecents();
      await refreshArchived();
      flash("작품을 목록으로 되돌렸습니다.");
    } catch (e) {
      flash((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  }, [flash, refreshArchived, refreshRecents]);

  const restoreFromBackup = useCallback(async (backup: unknown) => {
    setBusy("백업 여는 중");
    try {
      const res = await client.startFromBackup(backup);
      await refreshRecents();
      flash("백업으로 작품을 만들었습니다.");
      enterStudio(res.project);
    } catch (e) {
      flash((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  }, [enterStudio, flash, refreshRecents]);

  const overwriteFromBackup = useCallback(async (id: string, backup: unknown) => {
    setBusy("백업 덮어쓰는 중");
    try {
      await client.overwriteFromBackup(id, backup);
      await refreshRecents();
      flash("작품을 백업으로 덮어썼습니다.");
      openProject(id);
    } catch (e) {
      flash((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  }, [flash, openProject, refreshRecents]);

  if (session.authMode === "loading") {
    return <div className="studio-boot" data-testid="auth-loading">작품 목록을 여는 중</div>;
  }

  if (session.authMode === "error") {
    return <NetworkErrorGate onRetry={session.retryHealth} />;
  }

  if (!session.canAccess) {
    return session.authMode === "session" ? <SessionGate /> : <AccessGate onUnlock={session.unlock} error={session.betaError} />;
  }

  return (
    <>
      <ProjectManager
        projects={session.recents}
        archived={archived}
        busy={busy}
        onRefresh={refreshRecents}
        onOpen={openProject}
        onContinue={continueProject}
        onArchive={(id) => void archiveProject(id)}
        onRestore={(id) => void restoreProject(id)}
        onStart={start}
        onStartFromManuscript={startFromManuscript}
        onStartFromBatch={startFromBatch}
        onRestoreFromBackup={(backup) => void restoreFromBackup(backup)}
        onOverwriteFromBackup={(id, backup) => void overwriteFromBackup(id, backup)}
        onNotify={flash}
        sessionUser={session.sessionUser}
        loadState={session.projectsState}
        onRetryProjects={() => void session.refreshRecents()}
      />
      {toast && <div className={`toast ${toast.err ? "err" : ""}`}>{toast.msg}</div>}
    </>
  );
}
