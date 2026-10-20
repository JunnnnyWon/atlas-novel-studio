import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { parseJsonBackup, projectFromBackup } from "@/lib/atlas2/backup";
import { getProject, saveProject } from "@/lib/atlas2/store";
import { stripManuscriptBodies } from "@/lib/atlas2/project-view";
import { trackRoute } from "@/lib/atlas-route-tracking";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handlePOST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "admin");
  if (!auth.ok) return auth.response;
  let body: { backup?: unknown; confirm?: boolean };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  }
  if (body.confirm !== true) {
    return NextResponse.json({ error: "기존 작품을 덮어쓰려면 확인이 필요합니다." }, { status: 400 });
  }
  const parsed = parseJsonBackup(body.backup);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const existing = await getProject(id);
  if (!existing) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  const restored = await saveProject(projectFromBackup(parsed.backup, existing), auth.actor.userId);
  return NextResponse.json({ project: stripManuscriptBodies(restored) });
}

export const POST = trackRoute("project.restored_from_backup", handlePOST);
