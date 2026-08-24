import { NextRequest, NextResponse } from "next/server";
import { guardAtlasWorkspaceRequest } from "@/lib/atlas-auth";
import { applyCanonDecision, type CanonCandidate, type WorkspacePatch } from "@/lib/atlas-engine";
import { resolveWorkspaceStorage, workspaceStorageScope } from "@/lib/atlas-storage";
import { tenantWorkspaceFromRequest } from "@/lib/atlas-tenant";
import type { EvidenceSource } from "@/lib/atlas-data";
import type { WorkspaceStorage, WorkspaceStorageScope } from "@/lib/atlas-storage";

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isCanonCandidate(value: unknown): value is CanonCandidate {
  if (!value || typeof value !== "object") return false;

  const candidate = value as Partial<CanonCandidate>;
  return (
    nonEmptyString(candidate.id) &&
    nonEmptyString(candidate.subject) &&
    nonEmptyString(candidate.predicate) &&
    nonEmptyString(candidate.object) &&
    nonEmptyString(candidate.sourceId) &&
    nonEmptyString(candidate.evidence) &&
    Array.isArray(candidate.tags)
  );
}

async function appendCandidateAuditTrail(input: {
  storage: WorkspaceStorage;
  workspace: ReturnType<typeof tenantWorkspaceFromRequest>;
  scope: WorkspaceStorageScope;
  candidate: CanonCandidate;
  sourceId?: string;
}) {
  for (const entry of input.candidate.auditTrail ?? []) {
    await input.storage.appendAuditEvent(
      {
        tenantId: input.workspace.tenantId,
        workspaceId: input.workspace.workspaceId,
        type: entry.type === "edited" ? "canon.candidate.edited" : "canon.candidate.merged",
        actor: "writer",
        payload: {
          candidateId: entry.candidateId,
          fromCandidateIds: entry.fromCandidateIds,
          changedFields: entry.changedFields,
          sourceSpanIds: entry.sourceSpanIds,
          sourceId: input.sourceId ?? input.candidate.sourceId
        }
      },
      input.workspace.auditPath,
      input.scope
    );
  }
}

export async function POST(request: NextRequest) {
  const workspace = tenantWorkspaceFromRequest(request, {
    root: process.env.ATLAS_WORKSPACE_ROOT,
    explicitWorkspacePath: process.env.ATLAS_WORKSPACE_PATH
  });
  const authResponse = await guardAtlasWorkspaceRequest(request, workspace, "write");
  if (authResponse) return authResponse;

  const body = (await request.json().catch(() => ({}))) as {
    projectPatch?: WorkspacePatch;
    source?: EvidenceSource;
    candidate?: CanonCandidate;
    decision?: "approve" | "reject";
    persist?: boolean;
  };

  if (!isCanonCandidate(body.candidate)) {
    return NextResponse.json({ error: "valid canon candidate is required" }, { status: 400 });
  }

  if (body.decision !== "approve" && body.decision !== "reject") {
    return NextResponse.json({ error: "decision must be approve or reject" }, { status: 400 });
  }
  const decision = body.decision;

  if (body.persist) {
    const storage = resolveWorkspaceStorage();
    const scope = workspaceStorageScope(workspace);
    const patch = await storage.persistCanonDecision(
      {
        source: body.source,
        candidate: body.candidate,
        decision
      },
      workspace.workspacePath,
      scope
    );
    await appendCandidateAuditTrail({
      storage,
      workspace,
      scope,
      candidate: body.candidate,
      sourceId: body.source?.id
    });
    await storage.appendAuditEvent(
      {
        tenantId: workspace.tenantId,
        workspaceId: workspace.workspaceId,
        type: decision === "approve" ? "canon.approved" : "canon.rejected",
        actor: "writer",
        payload: {
          candidateId: body.candidate.id,
          subject: body.candidate.subject,
          predicate: body.candidate.predicate,
          sourceSpanIds: body.candidate.sourceSpanIds,
          confidence: body.candidate.confidence,
          sourceId: body.source?.id ?? body.candidate.sourceId
        }
      },
      workspace.auditPath,
      scope
    );
    return NextResponse.json(patch);
  }

  return NextResponse.json(
    applyCanonDecision({
      projectPatch: body.projectPatch ?? { sources: body.source ? [body.source] : [], canonFacts: [] },
      candidate: body.candidate,
      decision
    })
  );
}
