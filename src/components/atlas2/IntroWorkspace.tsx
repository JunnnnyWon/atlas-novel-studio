"use client";

import { AccessGate, NetworkErrorGate, SessionGate } from "./AccessGate";
import LandingV2 from "./LandingV2";
import { useAtlasSession } from "./useAtlasSession";

export default function IntroWorkspace() {
  const session = useAtlasSession();

  if (session.authMode === "loading") {
    return <div className="home" />;
  }

  if (session.authMode === "error") {
    return <NetworkErrorGate onRetry={session.retryHealth} />;
  }

  if (!session.canAccess) {
    return session.authMode === "session" ? <SessionGate /> : <AccessGate onUnlock={session.unlock} error={session.betaError} />;
  }

  return <LandingV2 sessionUser={session.sessionUser} />;
}
