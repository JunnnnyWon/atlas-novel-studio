import { NextResponse } from "next/server";
import { guardAtlasWorkspaceRequest } from "@/lib/atlas-auth";
import { redactUploadIngestionJob, summarizeUploadIngestionOps } from "@/lib/atlas-ingestion-jobs";
import { readUploadIngestionJobs, runNextUploadIngestionJob } from "@/lib/atlas-ocr-worker";
import { resolveWorkspaceStorage, workspaceStorageScope } from "@/lib/atlas-storage";
import { tenantWorkspaceFromRequest } from "@/lib/atlas-tenant";

export async function POST(request: Request) {
  const workspace = tenantWorkspaceFromRequest(request, {
    root: process.env.ATLAS_WORKSPACE_ROOT,
    explicitWorkspacePath: process.env.ATLAS_WORKSPACE_PATH
  });
  const authResponse = await guardAtlasWorkspaceRequest(request, workspace, "write");
  if (authResponse) return authResponse;

  const storage = resolveWorkspaceStorage();
  const scope = workspaceStorageScope(workspace);
  const currentJobs = await readUploadIngestionJobs(workspace.ingestionPath);
  const currentOps = summarizeUploadIngestionOps(currentJobs);
  if (currentOps.scheduler.runnable > 0 && !currentOps.scheduler.shouldRun) {
    return NextResponse.json({
      status: "busy",
      workspace: {
        tenantId: workspace.tenantId,
        workspaceId: workspace.workspaceId
      },
      ops: currentOps
    }, { status: 202 });
  }

  const job = await runNextUploadIngestionJob({
    ingestionPath: workspace.ingestionPath,
    workspacePath: workspace.workspacePath,
    scope,
    persistSource: async (analysis) => {
      await storage.persistEvidenceSource(analysis.source, workspace.workspacePath, scope);
    }
  });

  if (!job) {
    return NextResponse.json({
      status: "idle",
      workspace: {
        tenantId: workspace.tenantId,
        workspaceId: workspace.workspaceId
      },
      ops: currentOps
    });
  }

  await storage.appendAuditEvent(
    {
      tenantId: workspace.tenantId,
      workspaceId: workspace.workspaceId,
      type: "source.ocr.processed",
      actor: "system",
      payload: {
        jobId: job.id,
        fileName: job.fileName,
        kind: job.kind,
        status: job.status,
        attempt: job.attempt,
        candidateCount: job.result?.candidateCount,
        spanCount: job.result?.spanCount,
        textBytes: job.result?.textBytes,
        lastError: job.lastError
      }
    },
    workspace.auditPath,
    scope
  );

  return NextResponse.json({
    status: job.status,
    workspace: {
      tenantId: workspace.tenantId,
      workspaceId: workspace.workspaceId
    },
    ops: summarizeUploadIngestionOps(await readUploadIngestionJobs(workspace.ingestionPath)),
    job: redactUploadIngestionJob(job)
  });
}
