import { NextResponse } from "next/server";
import { evaluateAtlasReadiness } from "@/lib/atlas-readiness";

export function GET() {
  const report = evaluateAtlasReadiness();
  return NextResponse.json(report, {
    status: report.status === "not-ready" ? 503 : 200
  });
}
