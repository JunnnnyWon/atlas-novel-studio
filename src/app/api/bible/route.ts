import { NextResponse } from "next/server";
import { guardAtlasWorkspaceRequest } from "@/lib/atlas-auth";
import { generateStoryBible, mergeWorkspaceProject } from "@/lib/atlas-engine";
import { resolveWorkspaceStorage, workspaceStorageScope } from "@/lib/atlas-storage";
import { tenantWorkspaceFromRequest } from "@/lib/atlas-tenant";

export async function GET(request: Request) {
  const workspace = tenantWorkspaceFromRequest(request, {
    root: process.env.ATLAS_WORKSPACE_ROOT,
    explicitWorkspacePath: process.env.ATLAS_WORKSPACE_PATH
  });
  const authResponse = await guardAtlasWorkspaceRequest(request, workspace, "read");
  if (authResponse) return authResponse;

  const storage = resolveWorkspaceStorage();
  const scope = workspaceStorageScope(workspace);
  const patch = await storage.readWorkspacePatch(workspace.workspacePath, scope);
  const project = mergeWorkspaceProject(patch);

  return NextResponse.json({
    workspace: {
      tenantId: workspace.tenantId,
      workspaceId: workspace.workspaceId,
      sources: patch.sources.length,
      canonFacts: patch.canonFacts.length
    },
    bible: generateStoryBible(project)
  });
}
