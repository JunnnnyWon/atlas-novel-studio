import { NextResponse } from "next/server";
import { atlasAuthMode } from "@/lib/atlas-auth";
import { atlasProject } from "@/lib/atlas-data";

export function GET() {
  return NextResponse.json({
    ok: true,
    status: "ok",
    service: "atlas-service",
    project: atlasProject.title,
    authMode: atlasAuthMode(),
    modules: ["context", "story-bible", "project-start", "tenant", "project-access", "memberships", "readiness", "auth-oidc", "auth-logout", "audit", "agent", "model-router", "review", "scene", "reader", "export", "ingestion-worker"]
  });
}
