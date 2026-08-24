import { NextResponse } from "next/server";
import { guardAtlasWorkspaceRequest } from "@/lib/atlas-auth";
import { redactUploadIngestionJob, summarizeUploadIngestionOps } from "@/lib/atlas-ingestion-jobs";
import { readUploadIngestionJobs } from "@/lib/atlas-ocr-worker";
import { tenantWorkspaceFromRequest } from "@/lib/atlas-tenant";

export async function GET(request: Request) {
  const workspace = tenantWorkspaceFromRequest(request, {
    root: process.env.ATLAS_WORKSPACE_ROOT,
    explicitWorkspacePath: process.env.ATLAS_WORKSPACE_PATH
  });
  const authResponse = await guardAtlasWorkspaceRequest(request, workspace, "read");
  if (authResponse) return authResponse;

  const jobs = await readUploadIngestionJobs(workspace.ingestionPath);
  return NextResponse.json({
    workspace: {
      tenantId: workspace.tenantId,
      workspaceId: workspace.workspaceId
    },
    jobs: jobs.map(redactUploadIngestionJob),
    ops: summarizeUploadIngestionOps(jobs)
  });
}
