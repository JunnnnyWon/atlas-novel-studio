import { NextResponse } from "next/server";
import { requireAtlas2Project } from "@/lib/atlas2/access";
import { listAnswerPage } from "@/lib/atlas2/project-pages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireAtlas2Project(request, id, "read");
  if (!auth.ok) return auth.response;
  const search = new URL(request.url).searchParams;
  const page = await listAnswerPage(id, { cursor: search.get("cursor"), threadId: search.get("threadId") });
  if (!page) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  return NextResponse.json(page);
}
