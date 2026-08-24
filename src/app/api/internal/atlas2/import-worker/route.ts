import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { processOneImportWork } from "@/lib/atlas2/imports";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const expected = process.env.ATLAS_INTERNAL_WORKER_TOKEN?.trim();
  const supplied = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  const authorized = Boolean(expected && supplied && Buffer.byteLength(expected) === Buffer.byteLength(supplied)
    && timingSafeEqual(Buffer.from(expected), Buffer.from(supplied)));
  if (!authorized) return NextResponse.json({ error: "worker unauthorized" }, { status: 401 });
  return NextResponse.json(await processOneImportWork(request.headers.get("x-atlas-worker-id") || undefined));
}
