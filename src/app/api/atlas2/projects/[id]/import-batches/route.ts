import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { createImportBatch, listImportBatches, type ImportDestination, type ImportItemInput } from "@/lib/atlas2/imports";
import { field, lengthOf, trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireAtlas2Project(request, id, "read");
  if (!auth.ok) return auth.response;
  return NextResponse.json({ batches: await listImportBatches(id, auth.actor.userId) });
}

async function handlePOST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "write");
  if (!auth.ok) return auth.response;
  let body: { destination?: ImportDestination; items?: ImportItemInput[] };
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: "파일 목록을 읽지 못했습니다." }, { status: 400 }); }
  try {
    const batch = await createImportBatch(id, auth.actor.userId, body.destination || "sources", body.items || []);
    return NextResponse.json({ batch }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}

export const POST = trackRoute("import.batch_created", handlePOST, {
  requestJson: true,
  props: ({ requestBody }) => ({
    destination: field(requestBody, "destination"),
    files: lengthOf(field(requestBody, "items")),
    bytes: (field<Array<{ size?: number }>>(requestBody, "items") ?? []).reduce((sum, item) => sum + (Number(item.size) || 0), 0),
  }),
});
