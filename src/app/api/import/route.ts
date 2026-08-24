import { NextRequest, NextResponse } from "next/server";
import { guardAtlasWorkspaceRequest } from "@/lib/atlas-auth";
import { importSourceText } from "@/lib/atlas-engine";
import { resolveSourceAssetStorage } from "@/lib/atlas-source-assets";
import { resolveWorkspaceStorage, workspaceStorageScope } from "@/lib/atlas-storage";
import { tenantWorkspaceFromRequest } from "@/lib/atlas-tenant";
import { resolveMaxSourceTextBytes, sourceTextExceedsMaxBytes } from "@/lib/atlas-upload";

export async function POST(request: NextRequest) {
  const workspace = tenantWorkspaceFromRequest(request, {
    root: process.env.ATLAS_WORKSPACE_ROOT,
    explicitWorkspacePath: process.env.ATLAS_WORKSPACE_PATH
  });
  const authResponse = await guardAtlasWorkspaceRequest(request, workspace, "write");
  if (authResponse) return authResponse;

  const body = (await request.json().catch(() => ({}))) as { label?: string; text?: string; persist?: boolean };
  const label = typeof body.label === "string" ? body.label : "작가 메모";
  const text = typeof body.text === "string" ? body.text.trim() : "";

  if (!text) {
    return NextResponse.json({ error: "Import text is empty" }, { status: 400 });
  }

  if (sourceTextExceedsMaxBytes(text, resolveMaxSourceTextBytes())) {
    return NextResponse.json({ error: "Import text exceeds max source size" }, { status: 400 });
  }

  const analysis = importSourceText({ label, text });

  if (body.persist) {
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
}
