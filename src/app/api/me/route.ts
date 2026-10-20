import { NextResponse } from "next/server";
import { requireAtlas2Actor } from "@/lib/atlas2/access";
import { atlas2UserProfile } from "@/lib/atlas2/store";
import { getConsentState, getWriterProfile, npsDue } from "@/lib/atlas-analytics";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAtlas2Actor(request);
  if (!auth.ok) return auth.response;
  const authenticated = auth.actor.mode === "session";
  const userId = auth.actor.userId;
  const [user, consent, profile, nps] = await Promise.all([
    atlas2UserProfile(userId),
    authenticated ? getConsentState(userId) : null,
    authenticated ? getWriterProfile(userId) : null,
    authenticated ? npsDue(userId) : false,
  ]);
  return NextResponse.json({
    authenticated,
    mode: auth.actor.mode,
    user,
    consent,
    onboarding: profile
      ? { completed: Boolean(profile.completedAt), skipped: Boolean(profile.skippedAt) }
      : null,
    prompts: { nps },
  });
}
