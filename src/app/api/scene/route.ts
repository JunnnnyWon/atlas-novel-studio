import { NextRequest, NextResponse } from "next/server";
import { guardAtlasWorkspaceRequest } from "@/lib/atlas-auth";
import { mergeWorkspaceProject, sceneTonePresets, simulateScene, type SceneTone } from "@/lib/atlas-engine";
import { resolveWorkspaceStorage, workspaceStorageScope } from "@/lib/atlas-storage";
import { tenantWorkspaceFromRequest } from "@/lib/atlas-tenant";

function isSceneTone(value: unknown): value is SceneTone {
  return typeof value === "string" && (sceneTonePresets as readonly string[]).includes(value);
}

export async function POST(request: NextRequest) {
  const workspace = tenantWorkspaceFromRequest(request, {
    root: process.env.ATLAS_WORKSPACE_ROOT,
    explicitWorkspacePath: process.env.ATLAS_WORKSPACE_PATH
  });
  const authResponse = await guardAtlasWorkspaceRequest(request, workspace, "read");
  if (authResponse) return authResponse;

  const body = (await request.json().catch(() => ({}))) as { tone?: string };
  if (body.tone !== undefined && !isSceneTone(body.tone)) {
    return NextResponse.json(
      {
        error: "Unsupported scene tone",
        allowedTones: sceneTonePresets
      },
      { status: 400 }
    );
  }
  const tone = isSceneTone(body.tone) ? body.tone : "의심";

  const storage = resolveWorkspaceStorage();
  const patch = await storage.readWorkspacePatch(workspace.workspacePath, workspaceStorageScope(workspace));
  const project = mergeWorkspaceProject(patch);

  return NextResponse.json({
    workspace: {
      tenantId: workspace.tenantId,
      workspaceId: workspace.workspaceId,
      sources: patch.sources.length,
      canonFacts: patch.canonFacts.length
    },
    ...simulateScene(tone, project)
  });
}
