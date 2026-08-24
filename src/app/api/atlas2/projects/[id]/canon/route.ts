import { NextResponse } from "next/server";
import { getProject, saveProject } from "@/lib/atlas2/store";
import type { CanonKind } from "@/lib/atlas2/types";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KINDS: CanonKind[] = [
  "character",
  "setting",
  "event",
  "relationship",
  "foreshadowing",
  "knowledge",
];

// Writer approval gate: approve / reject / edit a candidate. Nothing becomes
// canon without an explicit approve here.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "write");
  if (!auth.ok) return auth.response;
  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });

  let body: {
    candidateId?: string;
    action?: "approve" | "reject" | "edit";
    patch?: { title?: string; statement?: string; detail?: string; kind?: CanonKind; tags?: string[] };
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  }

  const candidate = project.candidates.find((c) => c.id === body.candidateId);
  if (!candidate) return NextResponse.json({ error: "후보를 찾을 수 없습니다." }, { status: 404 });

  if (body.action === "approve") candidate.status = "approved";
  else if (body.action === "reject") candidate.status = "rejected";
  else if (body.action === "edit" && body.patch) {
    if (typeof body.patch.title === "string") candidate.title = body.patch.title.trim().slice(0, 40);
    if (typeof body.patch.statement === "string") candidate.statement = body.patch.statement.trim().slice(0, 220);
    if (typeof body.patch.detail === "string") candidate.detail = body.patch.detail.trim().slice(0, 300);
    if (body.patch.kind && KINDS.includes(body.patch.kind)) candidate.kind = body.patch.kind;
    if (Array.isArray(body.patch.tags)) candidate.tags = body.patch.tags.filter((t) => typeof t === "string").slice(0, 5);
  } else {
    return NextResponse.json({ error: "action은 approve|reject|edit 중 하나여야 합니다." }, { status: 400 });
  }
  candidate.updatedAt = Date.now();

  const saved = await saveProject(project, auth.actor.userId);
  return NextResponse.json({ project: saved, candidate });
}
