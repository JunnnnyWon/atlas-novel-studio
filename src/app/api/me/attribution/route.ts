import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Actor } from "@/lib/atlas2/access";
import { linkAttribution } from "@/lib/atlas-analytics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Links the browser's anonymous id and first/last marketing touch to the signed-in account. */
export async function POST(request: Request) {
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Actor(request);
  if (!auth.ok) return auth.response;
  if (auth.actor.mode !== "session") return NextResponse.json({ ok: true, skipped: true });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  await linkAttribution(auth.actor.userId, body);
  return NextResponse.json({ ok: true });
}
