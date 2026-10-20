import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/atlas-admin-auth";
import { updateFeedbackStatus } from "@/lib/atlas-admin-growth";
import { guardAtlas2MutationOrigin } from "@/lib/atlas2/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(request: Request) {
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requirePlatformAdmin(request);
  if (!auth.ok) return auth.response;
  const body = await request.json().catch(() => null) as { id?: unknown; status?: unknown } | null;
  try {
    const updated = await updateFeedbackStatus(String(body?.id ?? ""), String(body?.status ?? ""));
    if (!updated) return NextResponse.json({ error: "의견을 찾을 수 없습니다." }, { status: 404 });
    return NextResponse.json({ feedback: updated });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
