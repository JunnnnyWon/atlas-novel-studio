import { NextResponse } from "next/server";
import { guardAtlasWorkspaceRequest } from "@/lib/atlas-auth";
import { durableUploadIngestionJobResponse } from "@/lib/atlas-ingestion-jobs";
import { enqueueUploadIngestionJob } from "@/lib/atlas-ocr-worker";
import { resolveSourceAssetStorage } from "@/lib/atlas-source-assets";
import { planUploadedTextImport, resolveMaxSourceTextBytes } from "@/lib/atlas-upload";
import { resolveWorkspaceStorage, workspaceStorageScope } from "@/lib/atlas-storage";
import { tenantWorkspaceFromRequest } from "@/lib/atlas-tenant";

export async function POST(request: Request) {
  const workspace = tenantWorkspaceFromRequest(request, {
    root: process.env.ATLAS_WORKSPACE_ROOT,
    explicitWorkspacePath: process.env.ATLAS_WORKSPACE_PATH
  });
  const authResponse = await guardAtlasWorkspaceRequest(request, workspace, "write");
  if (authResponse) return authResponse;

  const formData = await request.formData().catch(() => null);
  const file = formData?.get("file");
  const label = formData?.get("label");
  const persist = formData?.get("persist") === "true";

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "file is required" }, { status: 400 });
  }

  try {
    const planned = await planUploadedTextImport(file, typeof label === "string" ? label : undefined, {
      maxBytes: resolveMaxSourceTextBytes()
    });
    if (planned.status === "queued") {
      if (persist) {
        const storage = resolveWorkspaceStorage();
        const scope = workspaceStorageScope(workspace);
        const durableJob = await enqueueUploadIngestionJob({
          ingestionPath: workspace.ingestionPath,
          workspacePath: workspace.workspacePath,
          scope,
          job: planned.job,
          label: typeof label === "string" ? label : undefined,
          contentType: file.type || "application/octet-stream",
          bytes: Buffer.from(await file.arrayBuffer())
        });
        await storage.appendAuditEvent(
          {
            tenantId: workspace.tenantId,
            workspaceId: workspace.workspaceId,
            type: "source.ocr.queued",
            actor: "system",
            payload: {
              jobId: durableJob.id,
              fileName: durableJob.fileName,
              kind: durableJob.kind,
              reason: durableJob.reason,
              contentType: durableJob.contentType,
              receivedBytes: durableJob.chunking.receivedBytes,
              maxAttempts: durableJob.retryPolicy.maxAttempts
            }
          },
          workspace.auditPath,
          scope
        );
        return NextResponse.json({
          status: "queued",
          job: durableUploadIngestionJobResponse(durableJob),
          workspace: {
            tenantId: workspace.tenantId,
            workspaceId: workspace.workspaceId
          }
        }, { status: 202 });
      }

      return NextResponse.json(planned, { status: 202 });
    }
    const { analysis } = planned;

    if (persist) {
      const storage = resolveWorkspaceStorage();
      const scope = workspaceStorageScope(workspace);
      const asset = await resolveSourceAssetStorage().putSourceAsset({
        source: analysis.source,
        scope,
        contentType: "text/plain; charset=utf-8"
      });
      const patch = await storage.persistEvidenceSource(analysis.source, workspace.workspacePath, scope);
      await storage.appendAuditEvent(
        {
          tenantId: workspace.tenantId,
          workspaceId: workspace.workspaceId,
          type: "source.imported",
          actor: "writer",
          payload: {
            sourceId: analysis.source.id,
            label: analysis.source.label,
            kind: analysis.source.kind,
            candidateCount: analysis.candidates.length,
            textLength: analysis.source.text.length,
            tags: analysis.source.tags,
            asset: {
              key: asset.key,
              bytes: asset.bytes,
              sha256: asset.sha256,
              storageKind: asset.storageKind
            }
          }
        },
        workspace.auditPath,
        scope
      );

      return NextResponse.json({
        ...analysis,
        asset,
        workspace: {
          tenantId: workspace.tenantId,
          workspaceId: workspace.workspaceId,
          sources: patch.sources.length,
          canonFacts: patch.canonFacts.length
        }
      });
    }

    return NextResponse.json(analysis);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "upload import failed" },
      { status: 400 }
    );
  }
}
