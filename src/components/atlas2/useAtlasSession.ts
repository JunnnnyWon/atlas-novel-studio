"use client";

import { useCallback, useEffect, useState } from "react";
import { client, type Meta } from "./client";
import type { ProjectSummary } from "@/lib/atlas2/types";

export type AtlasAuthMode = "loading" | "open" | "beta-token" | "session" | "error";
export type ProjectsLoadState = "idle" | "loading" | "ready" | "empty" | "error";

export function useAtlasSession() {
  const [authMode, setAuthMode] = useState<AtlasAuthMode>("loading");
  const [sessionUser, setSessionUser] = useState<{ email: string | null; displayName: string | null } | null>(null);
  const [betaReady, setBetaReady] = useState(false);
  const [betaError, setBetaError] = useState<string | null>(null);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [recents, setRecents] = useState<ProjectSummary[]>([]);
  const [projectsState, setProjectsState] = useState<ProjectsLoadState>("idle");
  const [healthNonce, setHealthNonce] = useState(0);

  const refreshRecents = useCallback(async () => {
    setProjectsState("loading");
    try {
      const { projects } = await client.listProjects();
      setRecents(projects);
      setProjectsState(projects.length === 0 ? "empty" : "ready");
    } catch {
      setProjectsState("error");
    }
  }, []);

  const retryHealth = useCallback(() => {
    setAuthMode("loading");
    setHealthNonce((value) => value + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/health")
      .then((response) => {
        if (!response.ok) throw new Error("health");
        return response.json();
      })
      .then(async (payload: { authMode?: string }) => {
        if (cancelled) return;
        if (payload.authMode === "session") {
          setAuthMode("session");
          const response = await fetch("/api/me");
          if (!response.ok) return;
          const me = await response.json() as { user?: { email?: string | null; displayName?: string | null } };
          setSessionUser({ email: me.user?.email || null, displayName: me.user?.displayName || null });
          return;
        }
        if (payload.authMode === "beta-token") {
          setAuthMode("beta-token");
          const session = await fetch("/api/auth/beta-session", { credentials: "same-origin" });
          setBetaReady(session.ok);
          return;
        }
        setAuthMode("open");
      })
      .catch(() => {
        if (!cancelled) setAuthMode("error");
      });
    return () => { cancelled = true; };
  }, [healthNonce]);

  const canAccess = authMode === "open" || (authMode === "beta-token" && betaReady) || (authMode === "session" && Boolean(sessionUser));

  useEffect(() => {
    if (!canAccess) return;
    client.meta().then(setMeta).catch(() =>
      setMeta({ llm: false, model: "local", provider: "local", embeddings: false, embeddingModel: null })
    );
    void refreshRecents();
  }, [canAccess, refreshRecents]);

  const unlock = useCallback(async (value: string) => {
    const token = value.trim();
    if (!token) return;
    setBetaError(null);
    const response = await fetch("/api/auth/beta-session", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    });
    if (!response.ok) {
      setBetaError("베타 접근 토큰이 올바르지 않습니다.");
      setBetaReady(false);
      return;
    }
    setBetaReady(true);
  }, []);

  const lock = useCallback(() => {
    void fetch("/api/auth/beta-session", { method: "DELETE", credentials: "same-origin" });
    setBetaReady(false);
    setRecents([]);
    setMeta(null);
    setProjectsState("idle");
  }, []);

  return {
    authMode,
    sessionUser,
    betaToken: betaReady ? "cookie" : "",
    betaError,
    meta,
    recents,
    projectsState,
    canAccess,
    unlock,
    lock,
    refreshRecents,
    retryHealth,
  };
}
