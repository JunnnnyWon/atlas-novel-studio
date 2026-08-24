import { NextResponse } from "next/server";
import { getImportBatch } from "@/lib/atlas2/imports";
import { requireAtlas2Project } from "@/lib/atlas2/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string; batchId: string }> }) {
  const { id, batchId } = await params;
  const auth = await requireAtlas2Project(request, id, "read");
  if (!auth.ok) return auth.response;
  const batch = await getImportBatch(id, batchId, auth.actor.userId);
  return batch ? NextResponse.json({ batch }) : NextResponse.json({ error: "가져오기 작업을 찾을 수 없습니다." }, { status: 404 });
}
