import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/lib/atlas-admin-auth";
import { exportGrowthDataset, isGrowthExportDataset, toCsv } from "@/lib/atlas-admin-growth";
import { trackServerEvent } from "@/lib/atlas-analytics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET ?dataset=users|daily|events|writing|feedback|cohorts&days=90&internal=0|1&reveal=0|1&format=csv|json */
export async function GET(request: Request) {
  const auth = await requirePlatformAdmin(request);
  if (!auth.ok) return auth.response;
  const url = new URL(request.url);
  const dataset = url.searchParams.get("dataset");
  if (!isGrowthExportDataset(dataset)) {
    return NextResponse.json({ error: "dataset must be users, daily, events, writing, feedback or cohorts" }, { status: 400 });
  }
  const reveal = url.searchParams.get("reveal") === "1";
  const days = Number(url.searchParams.get("days") || 90);
  const { columns, rows } = await exportGrowthDataset(dataset, {
    days,
    includeInternal: url.searchParams.get("internal") === "1",
    revealEmails: reveal,
  });
  void trackServerEvent(request, "admin.data_exported", {
    userId: auth.actor.userId,
    props: { dataset, days, rows: rows.length, reveal },
  });
  const stamp = new Date().toISOString().slice(0, 10);
  if (url.searchParams.get("format") === "json") {
    return NextResponse.json({ dataset, columns, rows });
  }
  return new NextResponse(toCsv(columns, rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="atlas-${dataset}-${stamp}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
