import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { queueBatchAnalysis } from "@/lib/atlas2/imports";
import { trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function handlePOST(request: Request, { params }: { params: Promise<{ id: string; batchId: string }> }) {
  const { id, batchId } = await params;
  const origin = guardAtlas2MutationOrigin(request); if (origin) return origin;
  const auth = await requireAtlas2Project(request, id, "write"); if (!auth.ok) return auth.response;
  try { return NextResponse.json({ batch: await queueBatchAnalysis(id, batchId, auth.actor.userId) }, { status: 202 }); }
  catch (error) { return NextResponse.json({ error: (error as Error).message }, { status: 400 }); }
}

export const POST = trackRoute("import.batch_analyzed", handlePOST);
