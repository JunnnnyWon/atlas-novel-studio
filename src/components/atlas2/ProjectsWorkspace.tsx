"use client";

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import type { Route } from "next";
import { client } from "./client";
import type { Project } from "@/lib/atlas2/types";
import { studioHref } from "@/lib/atlas2/studio-url";
import { AccessGate, NetworkErrorGate, SessionGate } from "./AccessGate";
import { ProjectManager } from "./ProjectManager";
import { useAtlasSession } from "./useAtlasSession";

export default function ProjectsWorkspace() {
  const router = useRouter();
  const session = useAtlasSession();
  const { refreshRecents } = session;
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; err?: boolean } | null>(null);

  const flash = useCallback((msg: string, err = false) => {
    setToast({ msg, err });
    window.setTimeout(() => setToast(null), 3200);
  }, []);

  const enterStudio = useCallback((project: Project) => {
    router.push(studioHref(project.id, project.manuscripts[0]?.id ?? null) as Route);
  }, [router]);

  const openProject = useCallback((id: string) => {
    router.push(studioHref(id, null) as Route);
  }, [router]);

  const start = useCallback(async (topic: string) => {
    setBusy("작품 만드는 중");
    try {
      const res = await client.startProject(topic);
      await refreshRecents();
      flash(res.fallback ? "간편 모드로 초안을 만들었어요" : "AI가 기획 초안을 만들었어요");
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

  const deleteProject = useCallback(async (id: string) => {
    setBusy("삭제 중");
    try {
      await client.deleteProject(id);
      await refreshRecents();
      flash("작품을 목록에서 삭제했습니다.");
    } catch (e) {
      flash((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  }, [flash, refreshRecents]);

  if (session.authMode === "loading") {
    return <div className="home" data-testid="auth-loading" />;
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
        busy={busy}
        onRefresh={refreshRecents}
        onOpen={openProject}
        onDelete={(id) => void deleteProject(id)}
        onStart={start}
        onStartFromManuscript={startFromManuscript}
        onStartFromBatch={startFromBatch}
        sessionUser={session.sessionUser}
        loadState={session.projectsState}
        onRetryProjects={() => void session.refreshRecents()}
      />
      {toast && <div className={`toast ${toast.err ? "err" : ""}`}>{toast.msg}</div>}
    </>
  );
}
