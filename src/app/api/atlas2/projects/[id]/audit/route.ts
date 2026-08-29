import { NextResponse } from "next/server";
import { requireAtlas2Project } from "@/lib/atlas2/access";
import { listAuditEvents } from "@/lib/atlas2/collaboration";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireAtlas2Project(request, id, "read");
  if (!auth.ok) return auth.response;
  const limit = Number(new URL(request.url).searchParams.get("limit") || "40");
  return NextResponse.json({ events: await listAuditEvents(id, Number.isFinite(limit) ? limit : 40) });
}
