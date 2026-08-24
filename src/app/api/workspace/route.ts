import { NextResponse } from "next/server";
import { guardAtlasWorkspaceRequest } from "@/lib/atlas-auth";
import { resolveWorkspaceStorage, workspaceStorageScope } from "@/lib/atlas-storage";
import { tenantWorkspaceFromRequest } from "@/lib/atlas-tenant";
import { resolveAtlasWorkspaceDeletion } from "@/lib/atlas-workspace-delete";
import type { WorkspacePatch, WorkspaceProject } from "@/lib/atlas-engine";
import type { CanonFact, Character, EpisodeBeat, EvidenceSource, ForeshadowingItem, ReaderComment } from "@/lib/atlas-data";

const evidenceSourceKinds = new Set<EvidenceSource["kind"]>([
  "synopsis",
  "episode",
  "character",
  "clue",
  "style",
  "reader"
]);

const canonStatuses = new Set<CanonFact["status"]>(["confirmed", "planned", "candidate", "needs_revalidation"]);
const foreshadowingStatuses = new Set<ForeshadowingItem["status"]>(["open", "callback-due", "payoff-ready"]);

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function stringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function positiveInteger(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) > 0;
}

function isEvidenceSource(value: unknown): value is EvidenceSource {
  if (!value || typeof value !== "object") return false;
  const source = value as Partial<EvidenceSource>;
  return (
    nonEmptyString(source.id) &&
    nonEmptyString(source.label) &&
    nonEmptyString(source.kind) &&
    evidenceSourceKinds.has(source.kind as EvidenceSource["kind"]) &&
    nonEmptyString(source.text) &&
    stringArray(source.tags)
  );
}

function isCharacter(value: unknown): value is Character {
  if (!value || typeof value !== "object") return false;
  const character = value as Partial<Character>;
  return (
    nonEmptyString(character.id) &&
    nonEmptyString(character.name) &&
    nonEmptyString(character.role) &&
    nonEmptyString(character.publicProfile) &&
    nonEmptyString(character.secret) &&
    stringArray(character.voiceAnchors) &&
    stringArray(character.relationshipAxes)
  );
}

function isEpisodeBeat(value: unknown): value is EpisodeBeat {
  if (!value || typeof value !== "object") return false;
  const beat = value as Partial<EpisodeBeat>;
  return (
    positiveInteger(beat.episode) &&
    nonEmptyString(beat.title) &&
    nonEmptyString(beat.goal) &&
    nonEmptyString(beat.conflict) &&
    nonEmptyString(beat.reveal) &&
    nonEmptyString(beat.emotionalReward) &&
    nonEmptyString(beat.cliffhanger)
  );
}

function isForeshadowingItem(value: unknown): value is ForeshadowingItem {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<ForeshadowingItem>;
  return (
    nonEmptyString(item.id) &&
    nonEmptyString(item.label) &&
    positiveInteger(item.setupEpisode) &&
    (item.callbackEpisode === undefined || positiveInteger(item.callbackEpisode)) &&
    nonEmptyString(item.payoffTarget) &&
    foreshadowingStatuses.has(item.status as ForeshadowingItem["status"])
  );
}

function isReaderComment(value: unknown): value is ReaderComment {
  if (!value || typeof value !== "object") return false;
  const comment = value as Partial<ReaderComment>;
  return nonEmptyString(comment.id) && positiveInteger(comment.episode) && nonEmptyString(comment.text);
}

function isWorkspaceProject(value: unknown): value is WorkspaceProject {
  if (!value || typeof value !== "object") return false;
  const project = value as Partial<WorkspaceProject>;
  return (
    nonEmptyString(project.title) &&
    nonEmptyString(project.genre) &&
    nonEmptyString(project.positioning) &&
    nonEmptyString(project.logline) &&
    nonEmptyString(project.target) &&
    Array.isArray(project.characters) &&
    project.characters.every(isCharacter) &&
    Array.isArray(project.episodeBeats) &&
    project.episodeBeats.every(isEpisodeBeat) &&
    Array.isArray(project.foreshadowing) &&
    project.foreshadowing.every(isForeshadowingItem) &&
    Array.isArray(project.readerComments) &&
    project.readerComments.every(isReaderComment)
  );
}

function isCanonFact(value: unknown): value is CanonFact {
  if (!value || typeof value !== "object") return false;
  const fact = value as Partial<CanonFact>;
  return (
    nonEmptyString(fact.id) &&
    nonEmptyString(fact.subject) &&
    nonEmptyString(fact.predicate) &&
    nonEmptyString(fact.object) &&
    canonStatuses.has(fact.status as CanonFact["status"]) &&
    nonEmptyString(fact.sourceId) &&
    stringArray(fact.tags)
  );
}

function isWorkspacePatch(value: unknown): value is WorkspacePatch {
  if (!value || typeof value !== "object") return false;
  const patch = value as Partial<WorkspacePatch>;
  return (
    (patch.project === undefined || isWorkspaceProject(patch.project)) &&
    Array.isArray(patch.sources) &&
    patch.sources.every(isEvidenceSource) &&
    Array.isArray(patch.canonFacts) &&
    patch.canonFacts.every(isCanonFact)
  );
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

  return NextResponse.json(await storage.readWorkspacePatch(workspace.workspacePath, scope));
}

export async function PUT(request: Request) {
  const workspace = tenantWorkspaceFromRequest(request, {
    root: process.env.ATLAS_WORKSPACE_ROOT,
    explicitWorkspacePath: process.env.ATLAS_WORKSPACE_PATH
  });
  const authResponse = await guardAtlasWorkspaceRequest(request, workspace, "write");
  if (authResponse) return authResponse;

  const body = (await request.json().catch(() => undefined)) as unknown;
  if (!isWorkspacePatch(body)) {
    return NextResponse.json({ error: "valid workspace patch is required" }, { status: 400 });
  }

  const storage = resolveWorkspaceStorage();
  const scope = workspaceStorageScope(workspace);
  const patch = await storage.writeWorkspacePatch(body, workspace.workspacePath, scope);
  await storage.appendAuditEvent(
    {
      tenantId: workspace.tenantId,
      workspaceId: workspace.workspaceId,
      type: "workspace.saved",
      actor: "writer",
      payload: {
        sources: patch.sources.length,
        canonFacts: patch.canonFacts.length
      }
    },
    workspace.auditPath,
    scope
  );

  return NextResponse.json(patch);
}

export async function DELETE(request: Request) {
  const workspace = tenantWorkspaceFromRequest(request, {
    root: process.env.ATLAS_WORKSPACE_ROOT,
    explicitWorkspacePath: process.env.ATLAS_WORKSPACE_PATH
  });
  const authResponse = await guardAtlasWorkspaceRequest(request, workspace, "admin");
  if (authResponse) return authResponse;

  const expected = `${workspace.tenantId}/${workspace.workspaceId}`;
  const body = (await request.json().catch(() => ({}))) as { confirm?: string };
  if (body.confirm !== expected) {
    return NextResponse.json(
      {
        error: "workspace delete confirmation required",
        expected
      },
      { status: 400 }
    );
  }

  const deletion = await resolveAtlasWorkspaceDeletion().deleteWorkspace({
    scope: {
      tenantId: workspace.tenantId,
      workspaceId: workspace.workspaceId
    },
    workspacePath: workspace.workspacePath,
    auditPath: workspace.auditPath,
    usagePath: workspace.usagePath
  });

  return NextResponse.json({
    ok: true,
    workspace: {
      tenantId: workspace.tenantId,
      workspaceId: workspace.workspaceId
    },
    deletion
  });
}
