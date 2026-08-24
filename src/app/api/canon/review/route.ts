import { NextResponse } from "next/server";
import { guardAtlasWorkspaceRequest } from "@/lib/atlas-auth";
import { resolveWorkspaceStorage, workspaceStorageScope } from "@/lib/atlas-storage";
import { tenantWorkspaceFromRequest } from "@/lib/atlas-tenant";

const reviewDecisions = new Set(["needs_changes", "ready_for_owner", "owner_approved_for_queue"]);
const reviewerRoles = new Set(["viewer", "writer", "owner"]);

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function normalizeDecision(value: unknown) {
  return typeof value === "string" && reviewDecisions.has(value) ? value : undefined;
}

function normalizeReviewerRole(value: unknown) {
  return typeof value === "string" && reviewerRoles.has(value) ? value : "writer";
}

export async function GET(request: Request) {
  const workspace = tenantWorkspaceFromRequest(request, {
    root: process.env.ATLAS_WORKSPACE_ROOT,
    explicitWorkspacePath: process.env.ATLAS_WORKSPACE_PATH
  });
  const authResponse = await guardAtlasWorkspaceRequest(request, workspace, "read");
  if (authResponse) return authResponse;

  const storage = resolveWorkspaceStorage();
  const scope = workspaceStorageScope(workspace);
  const events = await storage.readAuditEvents(workspace.auditPath, scope);

  return NextResponse.json({
    workspace: {
      tenantId: workspace.tenantId,
      workspaceId: workspace.workspaceId
    },
    reviews: events
      .filter((event) => event.type === "canon.reviewed")
      .map((event) => ({
        at: event.at,
        candidateId: event.payload.candidateId,
        decision: event.payload.decision,
        reviewerRole: event.payload.reviewerRole,
        commentLength: event.payload.commentLength
      }))
  });
}

export async function POST(request: Request) {
  const workspace = tenantWorkspaceFromRequest(request, {
    root: process.env.ATLAS_WORKSPACE_ROOT,
    explicitWorkspacePath: process.env.ATLAS_WORKSPACE_PATH
  });
  const authResponse = await guardAtlasWorkspaceRequest(request, workspace, "write");
  if (authResponse) return authResponse;

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const candidateId = nonEmptyString(body.candidateId) ? body.candidateId.trim() : "";
  const decision = normalizeDecision(body.decision);
  if (!candidateId || !decision) {
    return NextResponse.json(
      { error: "valid candidateId and review decision are required" },
      { status: 400 }
    );
  }

  const storage = resolveWorkspaceStorage();
  const scope = workspaceStorageScope(workspace);
  await storage.readWorkspacePatch(workspace.workspacePath, scope);
  const review = {
    candidateId,
    decision,
    reviewerRole: normalizeReviewerRole(body.reviewerRole),
    commentLength: typeof body.comment === "string" ? body.comment.length : 0
  };

  await storage.appendAuditEvent(
    {
      tenantId: workspace.tenantId,
      workspaceId: workspace.workspaceId,
      type: "canon.reviewed",
      actor: "writer",
      payload: review
    },
    workspace.auditPath,
    scope
  );

  return NextResponse.json({
    ok: true,
    workspace: {
      tenantId: workspace.tenantId,
      workspaceId: workspace.workspaceId
    },
    review
  });
}
