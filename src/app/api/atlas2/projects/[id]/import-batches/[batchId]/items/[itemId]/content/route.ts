import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { MAX_IMPORT_BYTES, uploadImportItem } from "@/lib/atlas2/imports";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PUT(request: Request, { params }: { params: Promise<{ id: string; batchId: string; itemId: string }> }) {
  const { id, batchId, itemId } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "write");
  if (!auth.ok) return auth.response;
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (!Number.isSafeInteger(contentLength) || contentLength < 1 || contentLength > MAX_IMPORT_BYTES) {
    return NextResponse.json({ error: "파일 크기를 확인할 수 없거나 200MB를 초과했습니다." }, { status: 413 });
  }
  try {
    await uploadImportItem(id, batchId, itemId, auth.actor.userId, request.body, contentLength);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
