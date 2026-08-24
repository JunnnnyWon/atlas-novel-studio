import { NextResponse } from "next/server";
import { guardAtlasWorkspaceRequest } from "@/lib/atlas-auth";
import { analyzeReaderSignals, mergeWorkspaceProject } from "@/lib/atlas-engine";
import type { ReaderComment } from "@/lib/atlas-data";
import { resolveWorkspaceStorage, workspaceStorageScope } from "@/lib/atlas-storage";
import { tenantWorkspaceFromRequest } from "@/lib/atlas-tenant";

type ReaderImportBody = {
  provider?: unknown;
  importMode?: unknown;
  comments?: unknown;
  csv?: unknown;
};

function safeProvider(value: unknown): string {
  if (typeof value !== "string") return "writer-provided";
  const normalized = value.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return normalized || "writer-provided";
}

function numberValue(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, Math.floor(value));
  if (typeof value === "string" && /^\d+$/.test(value.trim())) return Number(value.trim());
  return fallback;
}

function commentRowsFromCsv(value: unknown): unknown[] {
  if (typeof value !== "string") return [];
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(1)
    .map((line) => {
      const [episode, ...textParts] = line.split(",");
      return {
        episode,
        text: textParts.join(",").trim()
      };
    });
}

function normalizeReaderImportComments(body: ReaderImportBody, provider: string): ReaderComment[] {
  const rows = Array.isArray(body.comments) ? body.comments : commentRowsFromCsv(body.csv);

  return rows.flatMap((row, index): ReaderComment[] => {
    if (!row || typeof row !== "object" || Array.isArray(row)) return [];
    const record = row as Record<string, unknown>;
    const text = typeof record.text === "string" ? record.text.trim() : "";
    if (!text) return [];
    const externalId = typeof record.externalId === "string" && record.externalId.trim()
      ? record.externalId.trim()
      : `${index + 1}`;
    return [{
      id: `reader-${provider}-${externalId}`.replace(/[^a-zA-Z0-9._-]+/g, "-"),
      episode: numberValue(record.episode, 0),
      text: text.slice(0, 4000)
    }];
  });
}

export async function GET(request: Request) {
  const workspace = tenantWorkspaceFromRequest(request, {
    root: process.env.ATLAS_WORKSPACE_ROOT,
    explicitWorkspacePath: process.env.ATLAS_WORKSPACE_PATH
  });
  const authResponse = await guardAtlasWorkspaceRequest(request, workspace, "read");
  if (authResponse) return authResponse;

  const storage = resolveWorkspaceStorage();
  const patch = await storage.readWorkspacePatch(workspace.workspacePath, workspaceStorageScope(workspace));
  const project = mergeWorkspaceProject(patch);
  const signals = analyzeReaderSignals(project);
  return NextResponse.json({
    workspace: {
      tenantId: workspace.tenantId,
      workspaceId: workspace.workspaceId,
      sources: patch.sources.length,
      canonFacts: patch.canonFacts.length
    },
    total: signals.length,
    actionable: signals.filter((signal) => signal.actionability === "high").length,
    hidden: signals.filter((signal) => signal.actionability === "hide").length,
    signals
  });
}

export async function POST(request: Request) {
  const workspace = tenantWorkspaceFromRequest(request, {
    root: process.env.ATLAS_WORKSPACE_ROOT,
    explicitWorkspacePath: process.env.ATLAS_WORKSPACE_PATH
  });
  const authResponse = await guardAtlasWorkspaceRequest(request, workspace, "write");
  if (authResponse) return authResponse;

  const body = (await request.json().catch(() => undefined)) as ReaderImportBody | undefined;
  if (!body || body.importMode !== "writer-opt-in") {
    return NextResponse.json({ error: "reader import requires importMode=writer-opt-in" }, { status: 400 });
  }

  const provider = safeProvider(body.provider);
  const importedComments = normalizeReaderImportComments(body, provider);
  if (importedComments.length === 0) {
    return NextResponse.json({ error: "at least one valid reader comment is required" }, { status: 400 });
  }

  const storage = resolveWorkspaceStorage();
  const scope = workspaceStorageScope(workspace);
  const patch = await storage.readWorkspacePatch(workspace.workspacePath, scope);
  const project = mergeWorkspaceProject(patch);
  const existingIds = new Set(project.readerComments.map((comment) => comment.id));
  const dedupedImportedComments = importedComments.filter((comment) => !existingIds.has(comment.id));
  const workspaceProject = {
    title: project.title,
    genre: project.genre,
    genrePresetId: project.genrePresetId,
    positioning: project.positioning,
    logline: project.logline,
    target: project.target,
    characters: project.characters,
    episodeBeats: project.episodeBeats,
    foreshadowing: project.foreshadowing,
    readerComments: project.readerComments
  };
  const nextPatch = await storage.writeWorkspacePatch(
    {
      sources: patch.sources,
      canonFacts: patch.canonFacts,
      project: {
        ...workspaceProject,
        readerComments: project.readerComments.concat(dedupedImportedComments)
      }
    },
    workspace.workspacePath,
    scope
  );

  await storage.appendAuditEvent(
    {
      tenantId: workspace.tenantId,
      workspaceId: workspace.workspaceId,
      type: "reader.imported",
      actor: "writer",
      payload: {
        provider,
        importMode: "writer-opt-in",
        imported: dedupedImportedComments.length,
        skippedDuplicates: importedComments.length - dedupedImportedComments.length,
        episodes: Array.from(new Set(dedupedImportedComments.map((comment) => comment.episode))).sort((a, b) => a - b)
      }
    },
    workspace.auditPath,
    scope
  );

  const signals = analyzeReaderSignals({
    ...project,
    readerComments: dedupedImportedComments
  });

  return NextResponse.json({
    provider,
    importMode: "writer-opt-in",
    imported: dedupedImportedComments.length,
    totalReaderComments: mergeWorkspaceProject(nextPatch).readerComments.length,
    signals
  });
}
