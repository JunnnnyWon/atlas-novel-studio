import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Actor } from "@/lib/atlas2/access";
import { getWriterProfile, saveWriterProfile, trackServerEvent } from "@/lib/atlas-analytics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAtlas2Actor(request);
  if (!auth.ok) return auth.response;
  return NextResponse.json({ profile: await getWriterProfile(auth.actor.userId) });
}

/** Body: { answers: { writer_stage: "...", genres: ["..."], ... } } or { skipped: true } */
export async function POST(request: Request) {
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Actor(request);
  if (!auth.ok) return auth.response;
  const body = await request.json().catch(() => null) as { answers?: Record<string, unknown>; skipped?: boolean } | null;
  if (!body) return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  const profile = await saveWriterProfile(auth.actor.userId, body.answers ?? {}, { skipped: body.skipped === true });
  void trackServerEvent(request, body.skipped ? "onboarding.skipped" : "onboarding.completed", {
    userId: auth.actor.userId,
    props: body.skipped ? {} : {
      writerStage: profile.writerStage ?? undefined,
      experience: profile.experience ?? undefined,
      weeklyHours: profile.weeklyHours ?? undefined,
      primaryGoal: profile.primaryGoal ?? undefined,
      heardFrom: profile.heardFrom ?? undefined,
      genres: profile.genres,
      platforms: profile.platforms,
      tools: profile.tools,
    },
  });
  return NextResponse.json({ profile });
}
