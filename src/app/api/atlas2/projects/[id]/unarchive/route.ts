import { NextResponse } from "next/server";
import { restoreArchivedProject } from "@/lib/atlas2/store";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handlePOST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "admin");
  if (!auth.ok) return auth.response;
  if (!await restoreArchivedProject(id)) {
    return NextResponse.json({ error: "30일 안에 보관한 작품만 되돌릴 수 있습니다." }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}

export const POST = trackRoute("project.unarchived", handlePOST);
