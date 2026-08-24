"use client";

import { AccessGate, SessionGate } from "./AccessGate";
import LandingV2 from "./LandingV2";
import { useAtlasSession } from "./useAtlasSession";

export default function Workspace() {
  const session = useAtlasSession();

  if (session.authMode === "loading") {
    return <div className="home" />;
  }

  if (!session.canAccess) {
    return session.authMode === "session" ? <SessionGate /> : <AccessGate onUnlock={session.unlock} />;
  }

  return <LandingV2 sessionUser={session.sessionUser} />;
}
