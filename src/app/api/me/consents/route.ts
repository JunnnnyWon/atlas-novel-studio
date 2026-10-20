import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Actor } from "@/lib/atlas2/access";
import { getConsentState, saveConsents, trackServerEvent } from "@/lib/atlas-analytics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAtlas2Actor(request);
  if (!auth.ok) return auth.response;
  return NextResponse.json({ consent: await getConsentState(auth.actor.userId) });
}

/** Body: { decisions: { terms: true, privacy: true, ai_content: false, ... }, source?: "consent_gate" | "settings" } */
export async function POST(request: Request) {
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Actor(request);
  if (!auth.ok) return auth.response;
  const body = await request.json().catch(() => null) as { decisions?: Record<string, unknown>; source?: string } | null;
  if (!body?.decisions || typeof body.decisions !== "object") {
    return NextResponse.json({ error: "동의 항목을 보내 주세요." }, { status: 400 });
  }
  try {
    const consent = await saveConsents(auth.actor.userId, body.decisions, body.source === "settings" ? "settings" : "consent_gate");
    void trackServerEvent(request, "consent.saved", {
      userId: auth.actor.userId,
      props: {
        source: body.source === "settings" ? "settings" : "consent_gate",
        ...Object.fromEntries(Object.entries(body.decisions).filter(([, value]) => typeof value === "boolean")),
      },
    });
    return NextResponse.json({ consent });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
