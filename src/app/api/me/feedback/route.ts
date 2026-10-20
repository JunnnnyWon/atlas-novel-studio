import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Actor } from "@/lib/atlas2/access";
import { analyticsIdsFromRequest, requestContext, saveFeedback, trackServerEvent } from "@/lib/atlas-analytics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Body: { kind: "bug"|"idea"|"praise"|"question"|"other"|"nps", message?, score?, projectId?, path?, contactOk?, context? } */
export async function POST(request: Request) {
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Actor(request);
  if (!auth.ok) return auth.response;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  try {
    const feedback = await saveFeedback({
      ...body,
      kind: body.kind,
      userId: auth.actor.userId,
      anonymousId: analyticsIdsFromRequest(request).anonymousId,
      context: { ...(body.context && typeof body.context === "object" ? body.context as Record<string, unknown> : {}), ...requestContext(request) },
    });
    void trackServerEvent(request, "feedback.submitted", {
      userId: auth.actor.userId,
      projectId: feedback.projectId,
      props: { kind: feedback.kind, score: feedback.score ?? undefined, messageChars: feedback.message?.length ?? 0, contactOk: feedback.contactOk },
    });
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
