import { NextResponse } from "next/server";
import { guardAtlasWorkspaceRequest } from "@/lib/atlas-auth";
import { resolveMaxAgentInputBytes, textExceedsMaxBytes } from "@/lib/atlas-input-limits";
import { generateWorkspacePatchFromTopic } from "@/lib/atlas-project-genesis";
import { resolveWorkspaceStorage, workspaceStorageScope } from "@/lib/atlas-storage";
import { tenantWorkspaceFromRequest } from "@/lib/atlas-tenant";

function topicBytes(topic: string) {
  return new TextEncoder().encode(topic).byteLength;
}

export async function POST(request: Request) {
  const workspace = tenantWorkspaceFromRequest(request, {
    root: process.env.ATLAS_WORKSPACE_ROOT,
    explicitWorkspacePath: process.env.ATLAS_WORKSPACE_PATH
  });
  const authResponse = await guardAtlasWorkspaceRequest(request, workspace, "write");
  if (authResponse) return authResponse;

  const body = (await request.json().catch(() => ({}))) as {
    topic?: string;
    persist?: boolean;
  };
  const topic = typeof body.topic === "string" ? body.topic.trim() : "";
  if (!topic) {
    return NextResponse.json({ error: "project topic is required" }, { status: 400 });
  }
  if (textExceedsMaxBytes(topic, resolveMaxAgentInputBytes())) {
    return NextResponse.json({ error: "Project topic exceeds max input size" }, { status: 400 });
  }

  const result = await generateWorkspacePatchFromTopic({ topic });
  const storage = resolveWorkspaceStorage();
  const scope = workspaceStorageScope(workspace);
  const patch = body.persist === false
    ? result.patch
    : await storage.writeWorkspacePatch(result.patch, workspace.workspacePath, scope);

  if (body.persist !== false) {
    await storage.appendAuditEvent(
      {
        tenantId: workspace.tenantId,
        workspaceId: workspace.workspaceId,
        type: "project.started",
        actor: "writer",
        payload: {
          title: patch.project?.title,
          source: result.source,
          topicBytes: topicBytes(topic),
          provider: result.modelRun.provider,
          model: result.modelRun.model,
          usedFallback: result.modelRun.usedFallback
        }
      },
      workspace.auditPath,
      scope
    );
  }

  return NextResponse.json({
    patch,
    source: result.source,
    warnings: result.warnings,
    modelRun: {
      provider: result.modelRun.provider,
      model: result.modelRun.model,
      usedFallback: result.modelRun.usedFallback,
      usage: result.modelRun.usage
    },
    workspace: {
      tenantId: workspace.tenantId,
      workspaceId: workspace.workspaceId
    }
  });
}
