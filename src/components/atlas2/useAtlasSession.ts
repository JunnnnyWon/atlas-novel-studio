"use client";

import { useCallback, useEffect, useState } from "react";
import { atlasBetaTokenStorageKey, normalizeAtlasBetaToken } from "@/lib/atlas-client-auth";
import { client, type Meta } from "./client";
import type { ProjectSummary } from "@/lib/atlas2/types";

export type AtlasAuthMode = "loading" | "open" | "beta-token" | "session";

export function useAtlasSession() {
  const [authMode, setAuthMode] = useState<AtlasAuthMode>("loading");
  const [sessionUser, setSessionUser] = useState<{ email: string | null; displayName: string | null } | null>(null);
  const [betaToken, setBetaToken] = useState("");
  const [meta, setMeta] = useState<Meta | null>(null);
  const [recents, setRecents] = useState<ProjectSummary[]>([]);

  const refreshRecents = useCallback(async () => {
    try {
      const { projects } = await client.listProjects();
      setRecents(projects);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    const storedToken = normalizeAtlasBetaToken(window.localStorage.getItem(atlasBetaTokenStorageKey));
    setBetaToken(storedToken);
    fetch("/api/health")
      .then((response) => response.json())
      .then(async (payload: { authMode?: string }) => {
        if (payload.authMode === "session") {
          setAuthMode("session");
          const response = await fetch("/api/me");
          if (!response.ok) return;
          const me = await response.json() as { user?: { email?: string | null; displayName?: string | null } };
          setSessionUser({ email: me.user?.email || null, displayName: me.user?.displayName || null });
          return;
        }
        setAuthMode(payload.authMode === "beta-token" ? "beta-token" : "open");
      })
      .catch(() => setAuthMode("open"));
  }, []);

  const canAccess = authMode === "open" || (authMode === "beta-token" && Boolean(betaToken)) || (authMode === "session" && Boolean(sessionUser));

  useEffect(() => {
    if (!canAccess) return;
    client.meta().then(setMeta).catch(() =>
      setMeta({ llm: false, model: "local", provider: "local", embeddings: false, embeddingModel: null })
    );
    refreshRecents();
  }, [canAccess, refreshRecents]);

  const unlock = useCallback((value: string) => {
    const normalized = normalizeAtlasBetaToken(value);
    if (!normalized) return;
    window.localStorage.setItem(atlasBetaTokenStorageKey, normalized);
    setBetaToken(normalized);
  }, []);

  const lock = useCallback(() => {
    window.localStorage.removeItem(atlasBetaTokenStorageKey);
    setBetaToken("");
    setRecents([]);
    setMeta(null);
  }, []);

  return {
    authMode,
    sessionUser,
    betaToken,
    meta,
    recents,
    canAccess,
    unlock,
    lock,
    refreshRecents,
  };
}
