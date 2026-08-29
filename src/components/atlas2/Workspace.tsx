"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { AccessGate, NetworkErrorGate, SessionGate } from "./AccessGate";
import { useAtlasSession } from "./useAtlasSession";

export default function Workspace() {
  const session = useAtlasSession();
  const router = useRouter();

  useEffect(() => {
    if (session.canAccess) router.replace("/projects");
  }, [session.canAccess, router]);

  if (session.authMode === "loading") {
    return <div className="home" />;
  }

  if (session.authMode === "error") {
    return <NetworkErrorGate onRetry={session.retryHealth} />;
  }

  if (!session.canAccess) {
    return session.authMode === "session" ? <SessionGate /> : <AccessGate onUnlock={session.unlock} error={session.betaError} />;
  }

  return <div className="home" data-testid="home-redirect" />;
}
