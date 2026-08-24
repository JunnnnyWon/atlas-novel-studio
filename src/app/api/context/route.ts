import { NextRequest, NextResponse } from "next/server";
import { guardAtlasWorkspaceRequest } from "@/lib/atlas-auth";
import { buildContextPacket, mergeWorkspaceProject } from "@/lib/atlas-engine";
import { resolveMaxContextQueryBytes, textExceedsMaxBytes } from "@/lib/atlas-input-limits";
import { resolveContextRetriever } from "@/lib/atlas-retrieval";
import { resolveWorkspaceStorage, workspaceStorageScope } from "@/lib/atlas-storage";
import { tenantWorkspaceFromRequest } from "@/lib/atlas-tenant";

export async function POST(request: NextRequest) {
  const workspace = tenantWorkspaceFromRequest(request, {
    root: process.env.ATLAS_WORKSPACE_ROOT,
    explicitWorkspacePath: process.env.ATLAS_WORKSPACE_PATH
  });
  const authResponse = await guardAtlasWorkspaceRequest(request, workspace, "read");
  if (authResponse) return authResponse;

  const body = (await request.json().catch(() => ({}))) as { query?: string };
  const query = typeof body.query === "string" && body.query.trim() ? body.query.trim() : "회귀 사실";
  if (textExceedsMaxBytes(query, resolveMaxContextQueryBytes())) {
    return NextResponse.json({ error: "Context query exceeds max query size" }, { status: 400 });
  }

  const storage = resolveWorkspaceStorage();
  const scope = workspaceStorageScope(workspace);
  const project = mergeWorkspaceProject(
    await storage.readWorkspacePatch(workspace.workspacePath, scope)
  );
  const retrieval = await resolveContextRetriever().retrieve({
    query,
    project,
    scope
  });

  return NextResponse.json(buildContextPacket(query, project, retrieval));
}
