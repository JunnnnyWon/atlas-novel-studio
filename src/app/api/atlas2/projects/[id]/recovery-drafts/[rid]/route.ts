import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { discardRecoveryDraft, getRecoveryDraft } from "@/lib/atlas2/recovery-drafts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteParams = { params: Promise<{ id: string; rid: string }> };

export async function GET(request: Request, { params }: RouteParams) {
  const { id, rid } = await params;
  const auth = await requireAtlas2Project(request, id, "read");
  if (!auth.ok) return auth.response;
  const draft = await getRecoveryDraft(id, rid);
  if (!draft) return NextResponse.json({ error: "복구 초안을 찾을 수 없습니다." }, { status: 404 });
  return NextResponse.json({ draft });
}

export async function DELETE(request: Request, { params }: RouteParams) {
  const { id, rid } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "write");
  if (!auth.ok) return auth.response;
  const ok = await discardRecoveryDraft(id, rid);
  if (!ok) return NextResponse.json({ error: "복구 초안을 찾을 수 없습니다." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
