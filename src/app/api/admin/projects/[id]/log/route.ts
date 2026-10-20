import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/atlas-admin-auth";
import { readAdminProjectLog } from "@/lib/atlas-admin-project-log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePlatformAdmin(request);
  if (!auth.ok) return auth.response;
  const { id } = await params;
  const url = new URL(request.url);
  return NextResponse.json(await readAdminProjectLog(id, {
    limit: Number(url.searchParams.get("limit") || "200"),
    before: url.searchParams.get("before"),
  }));
}
