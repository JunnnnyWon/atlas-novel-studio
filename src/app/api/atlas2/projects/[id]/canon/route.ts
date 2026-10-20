import { NextResponse } from "next/server";
import { Atlas2WriteConflictError, getProject, newId, saveProject } from "@/lib/atlas2/store";
import type { CanonCandidate, CanonKind, Project } from "@/lib/atlas2/types";
import { guardAtlas2MutationOrigin, requireAtlas2Project } from "@/lib/atlas2/access";
import { recordAuditEvent } from "@/lib/atlas2/collaboration";
import { listCanonPage } from "@/lib/atlas2/project-pages";
import { parseOptionalOrder } from "@/lib/atlas2/temporal-canon";
import { stripManuscriptBodies } from "@/lib/atlas2/project-view";
import { field, trackRoute } from "@/lib/atlas-route-tracking";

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

type CanonAction = "approve" | "reject" | "edit" | "create" | "retire" | "reopen" | "update-approved";

function applyPatch(candidate: CanonCandidate, patch?: {
  title?: string;
  statement?: string;
  detail?: string;
  kind?: CanonKind;
  tags?: string[];
  validFromChapterOrder?: number | null;
  validToChapterOrder?: number | null;
  revealedAtChapterOrder?: number | null;
  knownByCharacterIds?: string[];
  supersedesCanonId?: string | null;
}) {
  if (!patch) return;
  if (typeof patch.title === "string") candidate.title = patch.title.trim().slice(0, 40);
  if (typeof patch.statement === "string") candidate.statement = patch.statement.trim().slice(0, 220);
  if (typeof patch.detail === "string") candidate.detail = patch.detail.trim().slice(0, 300);
  if (patch.kind && KINDS.includes(patch.kind)) candidate.kind = patch.kind;
  if (Array.isArray(patch.tags)) candidate.tags = patch.tags.filter((tag) => typeof tag === "string").slice(0, 5);
  if (patch.validFromChapterOrder !== undefined) candidate.validFromChapterOrder = parseOptionalOrder(patch.validFromChapterOrder);
  if (patch.validToChapterOrder !== undefined) candidate.validToChapterOrder = parseOptionalOrder(patch.validToChapterOrder);
  if (patch.revealedAtChapterOrder !== undefined) candidate.revealedAtChapterOrder = parseOptionalOrder(patch.revealedAtChapterOrder);
  if (Array.isArray(patch.knownByCharacterIds)) {
    candidate.knownByCharacterIds = patch.knownByCharacterIds.filter((id) => typeof id === "string" && id.trim()).slice(0, 12);
  }
  if (patch.supersedesCanonId !== undefined) candidate.supersedesCanonId = patch.supersedesCanonId || undefined;
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireAtlas2Project(request, id, "read");
  if (!auth.ok) return auth.response;
  const search = new URL(request.url).searchParams;
  const page = await listCanonPage(id, {
    cursor: search.get("cursor"),
    status: search.get("status"),
    kind: search.get("kind"),
    through: search.get("through"),
  });
  if (!page) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
  return NextResponse.json(page);
}

async function handlePOST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const originResponse = guardAtlas2MutationOrigin(request);
  if (originResponse) return originResponse;
  const auth = await requireAtlas2Project(request, id, "write");
  if (!auth.ok) return auth.response;
  const project = await getProject(id);
  if (!project) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });

  let body: {
    candidateId?: string;
    action?: CanonAction;
    patch?: {
      title?: string;
      statement?: string;
      detail?: string;
      kind?: CanonKind;
      tags?: string[];
      validFromChapterOrder?: number | null;
      validToChapterOrder?: number | null;
      revealedAtChapterOrder?: number | null;
      knownByCharacterIds?: string[];
      supersedesCanonId?: string | null;
    };
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  }

  // Decisions are small, independent edits: on a concurrent save, reload and reapply
  // instead of failing (two tabs or co-writers deciding at once).
  let current = project;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await applyCanonDecision(current, body, auth.actor.userId, id);
    } catch (error) {
      if (!(error instanceof Atlas2WriteConflictError)) throw error;
      if (attempt >= 3) {
        return NextResponse.json({ error: "다른 곳에서 설정이 바뀌는 중입니다. 잠시 후 다시 시도해 주세요." }, { status: 409 });
      }
      const latest = await getProject(id);
      if (!latest) return NextResponse.json({ error: "작품을 찾을 수 없습니다." }, { status: 404 });
      current = latest;
    }
  }
}

type CanonDecisionBody = {
  candidateId?: string;
  action?: CanonAction;
  patch?: Parameters<typeof applyPatch>[1];
};

async function applyCanonDecision(project: Project, body: CanonDecisionBody, userId: string, id: string) {
  const now = Date.now();
  if (body.action === "create") {
    const statement = (body.patch?.statement || "").trim();
    const title = (body.patch?.title || "").trim();
    if (statement.length < 2 || title.length < 1) {
      return NextResponse.json({ error: "설정 이름과 문장을 입력하세요." }, { status: 400 });
    }
    const candidate: CanonCandidate = {
      id: newId("canon"),
      kind: body.patch?.kind && KINDS.includes(body.patch.kind) ? body.patch.kind : "setting",
      title: title.slice(0, 40),
      statement: statement.slice(0, 220),
      detail: body.patch?.detail?.trim().slice(0, 300),
      tags: Array.isArray(body.patch?.tags) ? body.patch.tags.filter((tag) => typeof tag === "string").slice(0, 5) : [],
      confidence: 1,
      confidenceSource: "local",
      evidence: [],
      status: "approved",
      origin: "local",
      createdAt: now,
      updatedAt: now,
    };
    applyPatch(candidate, body.patch);
    project.candidates.push(candidate);
    const saved = await saveProject(project, userId);
    return NextResponse.json({ project: stripManuscriptBodies(saved), candidate });
  }

  const candidate = project.candidates.find((item) => item.id === body.candidateId);
  if (!candidate) return NextResponse.json({ error: "후보를 찾을 수 없습니다." }, { status: 404 });

  if (body.action === "approve") candidate.status = "approved";
  else if (body.action === "reject") candidate.status = "rejected";
  else if (body.action === "retire") candidate.status = "retired";
  else if (body.action === "reopen") candidate.status = "pending";
  else if ((body.action === "edit" || body.action === "update-approved") && body.patch) {
    applyPatch(candidate, body.patch);
    if (body.action === "update-approved" && candidate.status === "approved") candidate.lastVerifiedAt = now;
  } else {
    return NextResponse.json({ error: "지원하지 않는 설정 동작입니다." }, { status: 400 });
  }
  candidate.updatedAt = now;

  const savedAfter = await saveProject(project, userId);
  if (body.action === "approve" || body.action === "reject" || body.action === "retire") {
    await recordAuditEvent({
      projectId: id,
      actorId: userId,
      action: body.action === "approve" ? "canon.approve" : body.action === "reject" ? "canon.reject" : "canon.retire",
      candidateId: candidate.id,
    });
  }
  return NextResponse.json({ project: stripManuscriptBodies(savedAfter), candidate });
}


export const POST = trackRoute("canon.decided", handlePOST, {
  requestJson: true,
  responseJson: true,
  name: ({ requestBody }) => {
    const action = String(field(requestBody, "action") ?? "unknown").replace(/[^a-z]+/g, "_");
    return `canon.${action || "unknown"}`;
  },
  props: ({ responseBody }) => ({
    kind: field(responseBody, "candidate", "kind"),
    origin: field(responseBody, "candidate", "origin"),
    status: field(responseBody, "candidate", "status"),
    confidence: field(responseBody, "candidate", "confidence"),
  }),
});
