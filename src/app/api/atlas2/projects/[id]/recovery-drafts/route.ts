import { NextResponse } from "next/server";
import { requireAtlas2Project } from "@/lib/atlas2/access";
import { listRecoveryDrafts } from "@/lib/atlas2/recovery-drafts";
import type { RecoveryDraftStatus } from "@/lib/atlas2/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireAtlas2Project(request, id, "read");
  if (!auth.ok) return auth.response;
  const status = (new URL(request.url).searchParams.get("status") || "open") as RecoveryDraftStatus;
  const drafts = await listRecoveryDrafts(id, status);
  return NextResponse.json({
    drafts: drafts.map((draft) => ({
      id: draft.id,
      chapterId: draft.chapterId,
      baseVersion: draft.baseVersion,
      serverVersion: draft.serverVersion,
      title: draft.title,
      status: draft.status,
      createdAt: draft.createdAt,
      checksum: draft.checksum,
    })),
  });
}
