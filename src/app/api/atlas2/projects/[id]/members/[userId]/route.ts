import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { removeProjectMember, updateProjectMemberRole } from "@/lib/atlas2/store";
import type { AtlasProjectRole } from "@/lib/atlas-auth";
import { trackRoute } from "@/lib/atlas-route-tracking";

type RouteParams = { params: Promise<{ id: string; userId: string }> };

function membershipError(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  if (message === "last-owner") {
    return NextResponse.json({ error: "프로젝트에는 최소 한 명의 소유자가 필요합니다." }, { status: 409 });
  }
  if (message === "membership-not-found") {
    return NextResponse.json({ error: "멤버를 찾을 수 없습니다." }, { status: 404 });
  }
  throw error;
}

async function handlePATCH(request: Request, { params }: RouteParams) {
  const { id, userId } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "admin");
  if (!auth.ok) return auth.response;
  const body = await request.json().catch(() => ({})) as { role?: AtlasProjectRole };
  if (body.role !== "viewer" && body.role !== "writer" && body.role !== "owner") {
    return NextResponse.json({ error: "올바른 역할을 선택하세요." }, { status: 400 });
  }
  try {
    return NextResponse.json({ membership: await updateProjectMemberRole(id, userId, body.role) });
  } catch (error) {
    return membershipError(error);
  }
}

async function handleDELETE(request: Request, { params }: RouteParams) {
  const { id, userId } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "admin");
  if (!auth.ok) return auth.response;
  try {
    await removeProjectMember(id, userId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return membershipError(error);
  }
}

export const PATCH = trackRoute("member.role_changed", handlePATCH);

export const DELETE = trackRoute("member.removed", handleDELETE);
