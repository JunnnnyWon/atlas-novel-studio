import { NextRequest, NextResponse } from "next/server";
import { guardAtlasWorkspaceRequest } from "@/lib/atlas-auth";
import { mergeWorkspaceProject, reviewDraft, reviewDraftBatch, type ReviewDraftBatchItem } from "@/lib/atlas-engine";
import { resolveMaxReviewDraftBytes, textExceedsMaxBytes } from "@/lib/atlas-input-limits";
import { resolveWorkspaceStorage, workspaceStorageScope } from "@/lib/atlas-storage";
import { tenantWorkspaceFromRequest } from "@/lib/atlas-tenant";

function normalizeBatchDrafts(value: unknown): ReviewDraftBatchItem[] | undefined {
  if (!Array.isArray(value)) return undefined;

  return value
    .map((entry) => {
      if (!entry || typeof entry !== "object") return undefined;
      const record = entry as Record<string, unknown>;
      const text = typeof record.text === "string" ? record.text : "";
      const episode = typeof record.episode === "number" && Number.isFinite(record.episode) ? record.episode : undefined;
      const title = typeof record.title === "string" ? record.title : undefined;
      return {
        ...(episode !== undefined ? { episode } : {}),
        ...(title !== undefined ? { title } : {}),
        text
      };
    })
    .filter((entry): entry is ReviewDraftBatchItem => Boolean(entry));
}

export async function POST(request: NextRequest) {
  const workspace = tenantWorkspaceFromRequest(request, {
    root: process.env.ATLAS_WORKSPACE_ROOT,
    explicitWorkspacePath: process.env.ATLAS_WORKSPACE_PATH
  });
  const authResponse = await guardAtlasWorkspaceRequest(request, workspace, "read");
  if (authResponse) return authResponse;

  const body = (await request.json().catch(() => ({}))) as { draft?: string; drafts?: unknown };
  const maxDraftBytes = resolveMaxReviewDraftBytes();
  const batchDrafts = normalizeBatchDrafts(body.drafts);
  if (batchDrafts && batchDrafts.length > 0) {
    const oversizedIndex = batchDrafts.findIndex((entry) => textExceedsMaxBytes(entry.text, maxDraftBytes));
    if (oversizedIndex >= 0) {
      return NextResponse.json({ error: `Review batch draft ${oversizedIndex + 1} exceeds max draft size` }, { status: 400 });
    }

    const storage = resolveWorkspaceStorage();
    const patch = await storage.readWorkspacePatch(workspace.workspacePath, workspaceStorageScope(workspace));
    const project = mergeWorkspaceProject(patch);
    const batch = reviewDraftBatch(batchDrafts, project);

    return NextResponse.json({
      mode: "batch",
      workspace: {
        tenantId: workspace.tenantId,
        workspaceId: workspace.workspaceId,
        sources: patch.sources.length,
        canonFacts: patch.canonFacts.length
      },
      issueCount: batch.issueCount,
      batch
    });
  }

  const draft = typeof body.draft === "string" ? body.draft : "";
  if (textExceedsMaxBytes(draft, maxDraftBytes)) {
    return NextResponse.json({ error: "Review draft exceeds max draft size" }, { status: 400 });
  }

  const storage = resolveWorkspaceStorage();
  const patch = await storage.readWorkspacePatch(workspace.workspacePath, workspaceStorageScope(workspace));
  const project = mergeWorkspaceProject(patch);
  const issues = reviewDraft(draft, project);

  return NextResponse.json({
    workspace: {
      tenantId: workspace.tenantId,
      workspaceId: workspace.workspaceId,
      sources: patch.sources.length,
      canonFacts: patch.canonFacts.length
    },
    issueCount: issues.length,
    issues
  });
}
