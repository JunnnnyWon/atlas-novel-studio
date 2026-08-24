import { NextResponse } from "next/server";
import { guardAtlasWorkspaceRequest } from "@/lib/atlas-auth";
import { resolveWorkspaceStorage, workspaceStorageScope } from "@/lib/atlas-storage";
import { tenantWorkspaceFromRequest } from "@/lib/atlas-tenant";

const feedbackCategories = new Set(["bug", "feature", "quality", "billing", "other"]);
const feedbackSeverities = new Set(["low", "medium", "high"]);

function parseCategory(value: unknown) {
  return typeof value === "string" && feedbackCategories.has(value) ? value : undefined;
}

function parseSeverity(value: unknown) {
  return typeof value === "string" && feedbackSeverities.has(value) ? value : "medium";
}

function parseArea(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 64) : "general";
}

export async function POST(request: Request) {
  const workspace = tenantWorkspaceFromRequest(request, {
    root: process.env.ATLAS_WORKSPACE_ROOT,
    explicitWorkspacePath: process.env.ATLAS_WORKSPACE_PATH
  });
  const authResponse = await guardAtlasWorkspaceRequest(request, workspace, "write");
  if (authResponse) return authResponse;

  const body = (await request.json().catch(() => ({}))) as {
    category?: unknown;
    area?: unknown;
    severity?: unknown;
    message?: unknown;
    contactEmail?: unknown;
  };
  const category = parseCategory(body.category);
  if (!category) {
    return NextResponse.json({ error: "valid feedback category is required" }, { status: 400 });
  }

  const message = typeof body.message === "string" ? body.message : "";
  const feedback = {
    category,
    area: parseArea(body.area),
    severity: parseSeverity(body.severity),
    messageLength: message.length,
    contactProvided: typeof body.contactEmail === "string" && body.contactEmail.trim().length > 0
  };
  const storage = resolveWorkspaceStorage();
  const scope = workspaceStorageScope(workspace);

  await storage.appendAuditEvent(
    {
      tenantId: workspace.tenantId,
      workspaceId: workspace.workspaceId,
      type: "feedback.submitted",
      actor: "writer",
      payload: feedback
    },
    workspace.auditPath,
    scope
  );

  return NextResponse.json({
    ok: true,
    feedback,
    workspace: {
      tenantId: workspace.tenantId,
      workspaceId: workspace.workspaceId
    }
  });
}
