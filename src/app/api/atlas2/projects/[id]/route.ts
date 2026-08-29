import { NextResponse } from "next/server";
import { archiveProject, getProjectMetadata } from "@/lib/atlas2/store";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireAtlas2Project(request, id, "read");
  if (!auth.ok) return auth.response;
  const project = await getProjectMetadata(id);
  if (!project) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  return NextResponse.json({ project, role: auth.role });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "admin");
  if (!auth.ok) return auth.response;
  if (!await archiveProject(id)) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
