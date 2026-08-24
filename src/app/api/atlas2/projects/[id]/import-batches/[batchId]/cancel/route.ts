import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { cancelBatch } from "@/lib/atlas2/imports";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request, { params }: { params: Promise<{ id: string; batchId: string }> }) {
  const { id, batchId } = await params;
  const origin = guardAtlas2MutationOrigin(request); if (origin) return origin;
  const auth = await requireAtlas2Project(request, id, "write"); if (!auth.ok) return auth.response;
  return NextResponse.json({ batch: await cancelBatch(id, batchId, auth.actor.userId) });
}
