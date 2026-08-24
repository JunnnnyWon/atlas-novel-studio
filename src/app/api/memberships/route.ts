import { NextResponse } from "next/server";
import { guardAtlasWorkspaceRequest, type AtlasProjectRole } from "@/lib/atlas-auth";
import { resolveMembershipStore } from "@/lib/atlas-memberships";
import { tenantWorkspaceFromRequest } from "@/lib/atlas-tenant";

type MembershipBody = {
  userId?: unknown;
  email?: unknown;
  role?: unknown;
};

function roleFromBody(value: unknown): AtlasProjectRole {
  return value === "viewer" || value === "writer" || value === "owner" ? value : "viewer";
}

function membershipWorkspace(request: Request) {
  return tenantWorkspaceFromRequest(request, {
    root: process.env.ATLAS_WORKSPACE_ROOT,
    explicitWorkspacePath: process.env.ATLAS_WORKSPACE_PATH
  });
}

function badRequest(reason: string) {
  return NextResponse.json({ error: "bad_request", reason }, { status: 400 });
}

export async function GET(request: Request) {
  const workspace = membershipWorkspace(request);
  const authResponse = await guardAtlasWorkspaceRequest(request, workspace, "admin");
  if (authResponse) return authResponse;

  const store = resolveMembershipStore();
  const memberships = await store.listWorkspaceMemberships({
    tenantId: workspace.tenantId,
    workspaceId: workspace.workspaceId
  });

  return NextResponse.json({
    tenantId: workspace.tenantId,
    workspaceId: workspace.workspaceId,
    memberships
  });
}

export async function PUT(request: Request) {
  const workspace = membershipWorkspace(request);
  const authResponse = await guardAtlasWorkspaceRequest(request, workspace, "admin");
  if (authResponse) return authResponse;

  const body = (await request.json().catch(() => ({}))) as MembershipBody;
  const userId = typeof body.userId === "string" ? body.userId.trim() : "";
  if (!userId) {
    return badRequest("userId is required");
  }

  const store = resolveMembershipStore();
  const membership = await store.upsertMembership({
    tenantId: workspace.tenantId,
    workspaceId: workspace.workspaceId,
    userId,
    email: typeof body.email === "string" ? body.email : undefined,
    role: roleFromBody(body.role)
  });

  return NextResponse.json({ membership });
}

export async function DELETE(request: Request) {
  const workspace = membershipWorkspace(request);
  const authResponse = await guardAtlasWorkspaceRequest(request, workspace, "admin");
  if (authResponse) return authResponse;

  const userId = new URL(request.url).searchParams.get("userId")?.trim();
  if (!userId) {
    return badRequest("userId is required");
  }

  const store = resolveMembershipStore();
  await store.deleteMembership({
    tenantId: workspace.tenantId,
    workspaceId: workspace.workspaceId,
    userId
  });

  return NextResponse.json({ ok: true });
}
