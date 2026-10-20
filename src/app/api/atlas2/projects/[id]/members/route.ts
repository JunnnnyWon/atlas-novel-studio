import { NextResponse } from "next/server";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { inviteProjectMember, listProjectMembers, hasAtlas2Postgres } from "@/lib/atlas2/store";
import { field, trackRoute } from "@/lib/atlas-route-tracking";

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const auth = await requireAtlas2Project(request, id, "read");
  if (!auth.ok) return auth.response;
  return NextResponse.json({
    members: await listProjectMembers(id),
    role: auth.role,
    membershipsEnabled: hasAtlas2Postgres(),
  });
}

async function handlePOST(request: Request, { params }: RouteParams) {
  const { id } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "admin");
  if (!auth.ok) return auth.response;
  if (!hasAtlas2Postgres()) {
    return NextResponse.json({ error: "멤버는 서버 작품에서만 초대할 수 있습니다." }, { status: 400 });
  }
  const body = await request.json().catch(() => ({})) as { email?: string; role?: string };
  const email = body.email?.trim().toLowerCase() || "";
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return NextResponse.json({ error: "올바른 이메일을 입력하세요." }, { status: 400 });
  }
  if (body.role !== "viewer" && body.role !== "writer") {
    return NextResponse.json({ error: "역할은 viewer 또는 writer여야 합니다." }, { status: 400 });
  }
  return NextResponse.json({ invitation: await inviteProjectMember(id, auth.actor.userId, email, body.role) }, { status: 201 });
}

export const POST = trackRoute("member.invited", handlePOST, {
  requestJson: true,
  props: ({ requestBody }) => ({ role: field(requestBody, "role") }),
});
