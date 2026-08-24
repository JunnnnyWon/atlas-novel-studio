import { NextResponse } from "next/server";
import { requireAtlas2Actor } from "@/lib/atlas2/access";
import { atlas2UserProfile } from "@/lib/atlas2/store";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAtlas2Actor(request);
  if (!auth.ok) return auth.response;
  return NextResponse.json({
    authenticated: auth.actor.mode === "session",
    mode: auth.actor.mode,
    user: await atlas2UserProfile(auth.actor.userId),
  });
}
