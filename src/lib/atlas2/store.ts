import { backfillProjectLifecycle } from "./source-lifecycle";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AtlasProjectRole } from "@/lib/atlas-auth";
import { recordOpsEvent } from "@/lib/atlas-ops-events";
import { recordProductEvent } from "@/lib/atlas-analytics";
import { isArchiveRestorable } from "./archive";
import { normalizeChapterWorkflow } from "./chapter-workflow";
import { buildProjectSummary } from "./project-summary";
import { toProjectMetadata } from "./project-view";
import { refreshSerialSummaries } from "./serial-summaries";
import type { ManuscriptChapter, ManuscriptRevision, Project, ProjectSummary } from "./types";

export function atlas2DataDir() {
  const value = process.env.ATLAS2_DATA_DIR?.trim();
  if (value && value !== "undefined") return value;
  return join(process.cwd(), ".atlas-data");
}

const DATA_DIR = atlas2DataDir();
let pool: import("pg").Pool | undefined;

export class Atlas2WriteConflictError extends Error {
  constructor() {
    super("Atlas2 project changed during save");
    this.name = "Atlas2WriteConflictError";
  }
}

function hasPostgres() {
  return Boolean(process.env.DATABASE_URL?.trim());
}

async function db() {
  if (!pool) {
    const { Pool } = await import("pg");
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
  }
  return pool;
}

export async function atlas2Database() {
  return db();
}

export function hasAtlas2Postgres() {
  return hasPostgres();
}

export async function withAtlas2User<T>(internalId: string, operation: (client: import("pg").PoolClient) => Promise<T>) {
  const client = await (await db()).connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE atlas_app");
    await client.query(`SELECT set_config('app.user_id', $1, TRUE)`, [internalId]);
    const result = await operation(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function ensureDir() {
  await mkdir(DATA_DIR, { recursive: true });
}

function projectPath(id: string) {
  return join(DATA_DIR, `${id}.json`);
}

export function newId(prefix: string) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function normalizeProject(project: Project): Project {
  const overviewStatus = project.overviewStatus
    || (project.creationMode === "manuscript" ? "empty" : "ready");
  const normalized: Project = {
    ...project,
    creationMode: project.creationMode === "manuscript" ? "manuscript" : "idea",
    manuscripts: Array.isArray(project.manuscripts)
      ? project.manuscripts.slice().sort((a, b) => a.order - b.order).map((chapter) => ({
        ...chapter,
        ...normalizeChapterWorkflow(chapter),
      }))
      : [],
    manuscriptRevisions: Array.isArray(project.manuscriptRevisions) ? project.manuscriptRevisions : [],
    sources: Array.isArray(project.sources) ? project.sources : [],
    candidates: Array.isArray(project.candidates) ? project.candidates : [],
    reviews: Array.isArray(project.reviews) ? project.reviews : [],
    answers: Array.isArray(project.answers) ? project.answers : [],
    overviewStatus,
    overviewSuggestion: project.overviewSuggestion,
  };
  return backfillProjectLifecycle(normalized).project;
}

function summary(project: Project, role?: AtlasProjectRole): ProjectSummary {
  return buildProjectSummary(project, role);
}

export async function ensureAtlas2User(externalUserId: string, profile?: {
  provider?: string;
  email?: string;
  emailVerified?: boolean;
  displayName?: string;
  avatarUrl?: string;
}) {
  if (!hasPostgres()) return externalUserId;
  const database = await db();
  const provider = profile?.provider || "atlas";
  const result = await database.query<{ id: string; inserted: boolean }>(
    `INSERT INTO atlas_users (
       oidc_provider, provider_subject, email, email_verified, display_name, avatar_url, last_login_at
     ) VALUES ($1, $2, $3, $4, $5, $6, NOW())
     ON CONFLICT (oidc_provider, provider_subject) DO UPDATE SET
       email = COALESCE(EXCLUDED.email, atlas_users.email),
       email_verified = EXCLUDED.email_verified OR atlas_users.email_verified,
       display_name = COALESCE(EXCLUDED.display_name, atlas_users.display_name),
       avatar_url = COALESCE(EXCLUDED.avatar_url, atlas_users.avatar_url),
       last_login_at = NOW()
     RETURNING id, (xmax = 0) AS inserted`,
    [provider, externalUserId, profile?.email || null, profile?.emailVerified || false, profile?.displayName || null, profile?.avatarUrl || null],
  );
  const row = result.rows[0];
  if (row?.inserted) {
    void recordOpsEvent({ type: "auth.signup", actorUserId: externalUserId });
    void recordProductEvent({ name: "auth.signup", source: "server", userId: externalUserId, props: { provider } });
  }
  return row?.id ?? externalUserId;
}

export async function acceptPendingAtlas2Invitations(externalUserId: string, email?: string) {
  if (!hasPostgres() || !email) return 0;
  const userId = await internalUserId(externalUserId);
  const database = await db();
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    const invitations = await client.query<{ id: string; project_id: string; role: AtlasProjectRole }>(
      `SELECT id, project_id, role FROM atlas_project_invitations
       WHERE LOWER(email) = LOWER($1) AND accepted_at IS NULL AND expires_at > NOW()
       FOR UPDATE`,
      [email],
    );
    for (const invitation of invitations.rows) {
      await client.query(
        `INSERT INTO atlas2_project_memberships (project_id, user_id, role)
         VALUES ($1, $2, $3)
         ON CONFLICT (project_id, user_id) DO NOTHING`,
        [invitation.project_id, userId, invitation.role],
      );
      await client.query(`UPDATE atlas_project_invitations SET accepted_at = NOW() WHERE id = $1`, [invitation.id]);
    }
    await client.query("COMMIT");
    return invitations.rowCount || 0;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function atlas2UserProfile(externalUserId: string) {
  if (!hasPostgres()) return { id: externalUserId, email: null, displayName: null, avatarUrl: null };
  const result = await (await db()).query<{
    id: string; email: string | null; display_name: string | null; avatar_url: string | null;
  }>(
    `SELECT id, email, display_name, avatar_url FROM atlas_users
     WHERE provider_subject = $1 ORDER BY last_login_at DESC LIMIT 1`,
    [externalUserId],
  );
  const row = result.rows[0];
  return row
    ? { id: row.id, email: row.email, displayName: row.display_name, avatarUrl: row.avatar_url }
    : { id: externalUserId, email: null, displayName: null, avatarUrl: null };
}

export async function listProjectMembers(projectId: string) {
  if (!hasPostgres()) return [];
  const result = await (await db()).query(
    `SELECT u.id, u.email, u.display_name AS "displayName", u.avatar_url AS "avatarUrl", m.role
     FROM atlas2_project_memberships m JOIN atlas_users u ON u.id = m.user_id
     WHERE m.project_id = $1 ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'writer' THEN 1 ELSE 2 END, u.email`,
    [projectId],
  );
  return result.rows;
}

export async function updateProjectMemberRole(projectId: string, memberId: string, role: AtlasProjectRole) {
  if (!hasPostgres()) throw new Error("Project memberships require PostgreSQL");
  const database = await db();
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    const current = await client.query<{ role: AtlasProjectRole }>(
      `SELECT role FROM atlas2_project_memberships WHERE project_id = $1 AND user_id = $2 FOR UPDATE`,
      [projectId, memberId],
    );
    if (!current.rows[0]) throw new Error("membership-not-found");
    if (current.rows[0].role === "owner" && role !== "owner") {
      const owners = await client.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM atlas2_project_memberships WHERE project_id = $1 AND role = 'owner'`,
        [projectId],
      );
      if (Number(owners.rows[0].count) <= 1) throw new Error("last-owner");
    }
    const result = await client.query(
      `UPDATE atlas2_project_memberships SET role = $3, updated_at = NOW()
       WHERE project_id = $1 AND user_id = $2 RETURNING project_id AS "projectId", user_id AS "userId", role`,
      [projectId, memberId, role],
    );
    await client.query("COMMIT");
    return result.rows[0];
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function removeProjectMember(projectId: string, memberId: string) {
  if (!hasPostgres()) throw new Error("Project memberships require PostgreSQL");
  const database = await db();
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    const current = await client.query<{ role: AtlasProjectRole }>(
      `SELECT role FROM atlas2_project_memberships WHERE project_id = $1 AND user_id = $2 FOR UPDATE`,
      [projectId, memberId],
    );
    if (!current.rows[0]) throw new Error("membership-not-found");
    if (current.rows[0].role === "owner") {
      const owners = await client.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count FROM atlas2_project_memberships WHERE project_id = $1 AND role = 'owner'`,
        [projectId],
      );
      if (Number(owners.rows[0].count) <= 1) throw new Error("last-owner");
    }
    await client.query(`DELETE FROM atlas2_project_memberships WHERE project_id = $1 AND user_id = $2`, [projectId, memberId]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function archiveProject(projectId: string) {
  if (!hasPostgres()) {
    const project = await getProject(projectId);
    if (!project || project.archivedAt) return false;
    await ensureDir();
    await writeFile(projectPath(projectId), JSON.stringify({ ...project, archivedAt: Date.now(), updatedAt: Date.now() }, null, 2), "utf8");
    void recordOpsEvent({ type: "project.archived", projectId, tenantId: "atlas2" });
    return true;
  }
  const result = await (await db()).query(
    `UPDATE atlas_projects
     SET archived_at = NOW(),
         project_state = jsonb_set(COALESCE(project_state, '{}'::jsonb), '{archivedAt}', to_jsonb((EXTRACT(EPOCH FROM NOW()) * 1000)::bigint))
     WHERE id = $1 AND archived_at IS NULL`,
    [projectId],
  );
  if (result.rowCount) {
    void recordOpsEvent({ type: "project.archived", projectId, tenantId: "atlas2" });
  }
  return Boolean(result.rowCount);
}

export async function restoreArchivedProject(projectId: string) {
  if (!hasPostgres()) {
    try {
      const project = normalizeProject(JSON.parse(await readFile(projectPath(projectId), "utf8")) as Project);
      if (!isArchiveRestorable(project.archivedAt)) return false;
      const next = { ...project };
      delete next.archivedAt;
      await writeFile(projectPath(projectId), JSON.stringify({ ...next, updatedAt: Date.now() }, null, 2), "utf8");
      return true;
    } catch {
      return false;
    }
  }
  const result = await (await db()).query(
    `UPDATE atlas_projects
     SET archived_at = NULL,
         project_state = COALESCE(project_state, '{}'::jsonb) - 'archivedAt'
     WHERE id = $1 AND archived_at IS NOT NULL AND archived_at > NOW() - INTERVAL '30 days'`,
    [projectId],
  );
  return Boolean(result.rowCount);
}

export async function inviteProjectMember(projectId: string, externalUserId: string, email: string, role: "viewer" | "writer") {
  const invitedBy = await internalUserId(externalUserId);
  const result = await (await db()).query(
    `INSERT INTO atlas_project_invitations (project_id, email, role, invited_by, expires_at)
     VALUES ($1, LOWER($2), $3, $4, NOW() + INTERVAL '7 days')
     ON CONFLICT (project_id, LOWER(email)) WHERE accepted_at IS NULL
     DO UPDATE SET role = EXCLUDED.role, invited_by = EXCLUDED.invited_by, expires_at = EXCLUDED.expires_at
     RETURNING id, project_id AS "projectId", email, role, expires_at AS "expiresAt"`,
    [projectId, email, role, invitedBy],
  );
  return result.rows[0];
}

export async function internalUserId(externalUserId: string) {
  if (!hasPostgres()) return externalUserId;
  const database = await db();
  const found = await database.query<{ id: string }>(
    `SELECT id FROM atlas_users WHERE provider_subject = $1 ORDER BY last_login_at DESC LIMIT 1`,
    [externalUserId],
  );
  return found.rows[0]?.id || ensureAtlas2User(externalUserId);
}

export async function projectRoleForUser(projectId: string, externalUserId: string): Promise<AtlasProjectRole | null> {
  if (!hasPostgres()) return "owner";
  const userId = await internalUserId(externalUserId);
  return withAtlas2User(userId, async (client) => {
    const result = await client.query<{ role: AtlasProjectRole }>(
      `SELECT role FROM atlas2_project_memberships WHERE project_id = $1 AND user_id = $2 LIMIT 1`,
      [projectId, userId],
    );
    return result.rows[0]?.role || null;
  });
}

async function syncManuscripts(
  client: import("pg").PoolClient,
  projectId: string,
  chapters: ManuscriptChapter[],
  revisions: ManuscriptRevision[],
) {
  const stored = await client.query<{
    id: string; title: string; chapter_order: number; version: number; last_analyzed_revision_id: string | null;
    content: string; content_rich: unknown | null; deleted_at: Date | null;
    active_analysis_source_id: string | null; analyzed_version: number | null;
    workflow_status: string | null; target_characters: number | null;
    deadline_at: Date | null; published_at: Date | null;
    pov_character: string | null; chapter_goal: string | null; author_note: string | null; hook_note: string | null;
  }>(`SELECT id, title, chapter_order, version, last_analyzed_revision_id, content, content_rich, deleted_at,
      active_analysis_source_id, analyzed_version, workflow_status, target_characters, deadline_at, published_at,
      pov_character, chapter_goal, author_note, hook_note
      FROM atlas_manuscript_chapters WHERE project_id = $1`, [projectId]);
  const storedById = new Map(stored.rows.map((row) => [row.id, row]));
  const orderChanged = chapters.some((chapter) => storedById.get(chapter.id)?.chapter_order !== chapter.order);
  if (orderChanged) {
    await client.query(`UPDATE atlas_manuscript_chapters SET chapter_order = chapter_order + 1000000 WHERE project_id = $1`, [projectId]);
  }
  for (const chapter of chapters) {
    const previous = storedById.get(chapter.id);
    const richEqual = JSON.stringify(previous?.content_rich ?? null) === JSON.stringify(chapter.contentRich ?? null);
    const deletedEqual = Boolean(previous?.deleted_at) === Boolean(chapter.deletedAt);
    if (!orderChanged && previous && previous.version === chapter.version && previous.title === chapter.title
      && previous.chapter_order === chapter.order
      && previous.content === (typeof chapter.content === "string" ? chapter.content : previous.content) && richEqual
      && previous.last_analyzed_revision_id === (chapter.lastAnalyzedRevisionId || null)
      && deletedEqual
      && previous.active_analysis_source_id === (chapter.activeAnalysisSourceId || null)
      && previous.analyzed_version === (chapter.analyzedVersion ?? null)
      && (previous.workflow_status || "draft") === (chapter.workflowStatus || "draft")
      && previous.target_characters === (chapter.targetCharacters ?? null)
      && Boolean(previous.deadline_at) === Boolean(chapter.deadlineAt)
      && Boolean(previous.published_at) === Boolean(chapter.publishedAt)
      && (previous.pov_character || null) === (chapter.povCharacter || null)
      && (previous.chapter_goal || null) === (chapter.chapterGoal || null)
      && (previous.author_note || null) === (chapter.authorNote || null)
      && (previous.hook_note || null) === (chapter.hookNote || null)) continue;
    await client.query(
      `INSERT INTO atlas_manuscript_chapters
       (id, project_id, title, chapter_order, content, content_rich, version, created_at, updated_at,
        deleted_at, active_analysis_source_id, analyzed_version, workflow_status, target_characters,
        deadline_at, published_at, pov_character, chapter_goal, author_note, hook_note)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, to_timestamp($8 / 1000.0), to_timestamp($9 / 1000.0),
        to_timestamp($10::double precision / 1000.0), $11, $12, $13, $14,
        to_timestamp($15::double precision / 1000.0), to_timestamp($16::double precision / 1000.0), $17, $18, $19, $20)
       ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, chapter_order = EXCLUDED.chapter_order,
         content = EXCLUDED.content, content_rich = EXCLUDED.content_rich, version = EXCLUDED.version,
         updated_at = EXCLUDED.updated_at, deleted_at = EXCLUDED.deleted_at,
         active_analysis_source_id = EXCLUDED.active_analysis_source_id, analyzed_version = EXCLUDED.analyzed_version,
         workflow_status = EXCLUDED.workflow_status, target_characters = EXCLUDED.target_characters,
         deadline_at = EXCLUDED.deadline_at, published_at = EXCLUDED.published_at,
         pov_character = EXCLUDED.pov_character, chapter_goal = EXCLUDED.chapter_goal,
         author_note = EXCLUDED.author_note, hook_note = EXCLUDED.hook_note`,
      [chapter.id, projectId, chapter.title, chapter.order, typeof chapter.content === "string" ? chapter.content : (previous?.content ?? ""),
        chapter.contentRich ? JSON.stringify(chapter.contentRich) : null,
        chapter.version, chapter.createdAt, chapter.updatedAt, chapter.deletedAt ?? null,
        chapter.activeAnalysisSourceId || null, chapter.analyzedVersion ?? null,
        chapter.workflowStatus || "draft", chapter.targetCharacters ?? null,
        chapter.deadlineAt ?? null, chapter.publishedAt ?? null,
        chapter.povCharacter || null, chapter.chapterGoal || null, chapter.authorNote || null, chapter.hookNote || null],
    );
  }
  for (const revision of revisions) {
    await client.query(
      `INSERT INTO atlas_manuscript_revisions
       (id, project_id, chapter_id, content, content_rich, title, checksum, version, reason, created_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, to_timestamp($10 / 1000.0))
       ON CONFLICT (id) DO NOTHING`,
      [
        revision.id, projectId, revision.chapterId, revision.content,
        revision.contentRich ? JSON.stringify(revision.contentRich) : null,
        revision.title || null, revision.checksum || null,
        revision.version, revision.reason, revision.createdAt,
      ],
    );
  }
  for (const chapter of chapters) {
    await client.query(
      `UPDATE atlas_manuscript_chapters SET last_analyzed_revision_id = $1,
         summary_text = $2, summary_source_version = $3
       WHERE id = $4 AND project_id = $5`,
      [
        chapter.lastAnalyzedRevisionId || null,
        chapter.summary?.text || null,
        chapter.summary?.sourceVersions[0]?.version ?? null,
        chapter.id,
        projectId,
      ],
    );
  }
  await client.query(
    `DELETE FROM atlas_manuscript_chapters WHERE project_id = $1 AND deleted_at IS NULL AND NOT (id = ANY($2::text[]))`,
    [projectId, chapters.map((chapter) => chapter.id)],
  );
  await client.query(
    `DELETE FROM atlas_manuscript_revisions WHERE project_id = $1 AND NOT (id = ANY($2::text[]))`,
    [projectId, revisions.map((revision) => revision.id)],
  );
}

async function syncSourcesAndCandidates(client: import("pg").PoolClient, project: Project) {
  const inactive = project.sources.filter((source) => source.state && source.state !== "active");
  const active = project.sources.filter((source) => !source.state || source.state === "active");
  for (const source of inactive.concat(active)) {
    await client.query(
      `INSERT INTO atlas2_sources
       (id, project_id, label, kind, text, manuscript_chapter_id, manuscript_revision_id, created_at, updated_at,
        lineage_key, state, deactivated_at, superseded_by_source_id, manuscript_version)
       VALUES ($1, $2, $3, $4, $5, $6, $7, to_timestamp($8 / 1000.0), NOW(),
        $9, $10, to_timestamp($11::double precision / 1000.0), $12, $13)
       ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label, kind = EXCLUDED.kind, text = EXCLUDED.text,
         manuscript_chapter_id = EXCLUDED.manuscript_chapter_id,
         manuscript_revision_id = EXCLUDED.manuscript_revision_id, updated_at = NOW(),
         lineage_key = EXCLUDED.lineage_key, state = EXCLUDED.state, deactivated_at = EXCLUDED.deactivated_at,
         superseded_by_source_id = EXCLUDED.superseded_by_source_id, manuscript_version = EXCLUDED.manuscript_version`,
      [source.id, project.id, source.label, source.kind, source.text, source.manuscriptChapterId || null,
        source.manuscriptRevisionId || null, source.createdAt, source.lineageKey, source.state || "active",
        source.deactivatedAt ?? null, source.supersededBySourceId || null, source.manuscriptVersion ?? null],
    );
    for (const span of source.spans) {
      await client.query(
        `INSERT INTO atlas2_source_spans
         (id, project_id, source_id, span_index, start_offset, end_offset, text, hash)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (project_id, id) DO UPDATE SET span_index = EXCLUDED.span_index, start_offset = EXCLUDED.start_offset,
           end_offset = EXCLUDED.end_offset, text = EXCLUDED.text, hash = EXCLUDED.hash`,
        [span.id, project.id, source.id, span.index, span.start, span.end, span.text, span.hash],
      );
    }
  }
  await client.query(
    `DELETE FROM atlas2_sources WHERE project_id = $1 AND NOT (id = ANY($2::text[]))`,
    [project.id, project.sources.map((source) => source.id)],
  );
  for (const candidate of project.candidates) {
    await client.query(
      `INSERT INTO atlas2_canon_candidates
       (id, project_id, kind, title, statement, detail, tags, confidence, confidence_source,
        evidence, status, origin, created_at, updated_at, evidence_source_ids, revalidation_reason,
        valid_from_chapter_order, valid_to_chapter_order, revealed_at_chapter_order,
        known_by_character_ids, supersedes_canon_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10::jsonb, $11, $12,
         to_timestamp($13 / 1000.0), to_timestamp($14 / 1000.0), $15::jsonb, $16,
         $17, $18, $19, $20::jsonb, $21)
       ON CONFLICT (id) DO UPDATE SET kind = EXCLUDED.kind, title = EXCLUDED.title,
         statement = EXCLUDED.statement, detail = EXCLUDED.detail, tags = EXCLUDED.tags,
         confidence = EXCLUDED.confidence, confidence_source = EXCLUDED.confidence_source,
         evidence = EXCLUDED.evidence, status = EXCLUDED.status, origin = EXCLUDED.origin,
         updated_at = EXCLUDED.updated_at, evidence_source_ids = EXCLUDED.evidence_source_ids,
         revalidation_reason = EXCLUDED.revalidation_reason,
         valid_from_chapter_order = EXCLUDED.valid_from_chapter_order,
         valid_to_chapter_order = EXCLUDED.valid_to_chapter_order,
         revealed_at_chapter_order = EXCLUDED.revealed_at_chapter_order,
         known_by_character_ids = EXCLUDED.known_by_character_ids,
         supersedes_canon_id = EXCLUDED.supersedes_canon_id`,
      [candidate.id, project.id, candidate.kind, candidate.title, candidate.statement, candidate.detail || null,
        JSON.stringify(candidate.tags), candidate.confidence, candidate.confidenceSource,
        JSON.stringify(candidate.evidence), candidate.status, candidate.origin, candidate.createdAt, candidate.updatedAt,
        JSON.stringify(candidate.evidenceSourceIds || []), candidate.revalidationReason || null,
        candidate.validFromChapterOrder ?? null, candidate.validToChapterOrder ?? null,
        candidate.revealedAtChapterOrder ?? null, JSON.stringify(candidate.knownByCharacterIds || []),
        candidate.supersedesCanonId || null],
    );
  }
  await client.query(
    `DELETE FROM atlas2_canon_candidates WHERE project_id = $1 AND NOT (id = ANY($2::text[]))`,
    [project.id, project.candidates.map((candidate) => candidate.id)],
  );
}

function normalizedSignature(project: Project) {
  const value = [
    project.sources.map((source) => `${source.id}:${source.text.length}:${source.spans.map((span) => span.hash).join("")}`).join("|"),
    project.candidates.map((candidate) => `${candidate.id}:${candidate.updatedAt}:${candidate.status}`).join("|"),
  ].join("//");
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

function lightweightProject(project: Project, signature: string): Project {
  return { ...project, manuscripts: [], manuscriptRevisions: [], sources: [], candidates: [], _normalizedSignature: signature } as Project;
}

export async function saveProject(project: Project, externalUserId?: string): Promise<Project> {
  const baseUpdatedAt = project.updatedAt;
  const next = refreshSerialSummaries(normalizeProject({ ...project, updatedAt: Date.now() }));
  const signature = normalizedSignature(next);
  if (!hasPostgres()) {
    await ensureDir();
    await writeFile(projectPath(next.id), JSON.stringify(next, null, 2), "utf8");
    return next;
  }
  if (!externalUserId) throw new Error("Atlas2 project writes require an authenticated user");
  const userId = await internalUserId(externalUserId);
  const database = await db();
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE atlas_app");
    await client.query(`SELECT set_config('app.user_id', $1, TRUE)`, [userId]);
    const existing = await client.query<{ id: string; normalized_signature: string | null }>(
      `SELECT id, project_state->>'_normalizedSignature' AS normalized_signature FROM atlas_projects WHERE id = $1 FOR UPDATE`, [next.id]);
    if (existing.rowCount === 0) {
      await client.query(
        `INSERT INTO atlas_projects
         (id, title, creation_mode, project_state, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4::jsonb, $5, to_timestamp($6 / 1000.0), to_timestamp($7 / 1000.0))`,
        [next.id, next.title, next.creationMode, JSON.stringify(lightweightProject(next, signature)), userId, next.createdAt, next.updatedAt],
      );
      await client.query(
        `INSERT INTO atlas2_project_memberships (project_id, user_id, role, created_by)
         VALUES ($1, $2, 'owner', $2)`,
        [next.id, userId],
      );
      void recordOpsEvent({
        type: "project.created",
        actorUserId: externalUserId,
        projectId: next.id,
        tenantId: "atlas2",
      });
    } else {
      const updated = await client.query(
        `UPDATE atlas_projects SET title = $2, creation_mode = $3, project_state = $4::jsonb,
         updated_at = to_timestamp($5 / 1000.0)
         WHERE id = $1 AND (project_state->>'updatedAt')::bigint = $6`,
        [next.id, next.title, next.creationMode, JSON.stringify(lightweightProject(next, signature)), next.updatedAt, baseUpdatedAt],
      );
      if (updated.rowCount === 0) throw new Atlas2WriteConflictError();
    }
    await syncManuscripts(client, next.id, next.manuscripts, next.manuscriptRevisions);
    if (existing.rowCount === 0 || existing.rows[0].normalized_signature !== signature) {
      await syncSourcesAndCandidates(client, next);
    }
    await client.query("COMMIT");
    return next;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function getProject(id: string): Promise<Project | null> {
  if (!hasPostgres()) {
    try {
      return normalizeProject(JSON.parse(await readFile(projectPath(id), "utf8")) as Project);
    } catch {
      return null;
    }
  }
  const database = await db();
  const result = await database.query<{ project_state: Project }>(
    `SELECT project_state FROM atlas_projects WHERE id = $1 AND archived_at IS NULL LIMIT 1`,
    [id],
  );
  if (!result.rows[0]) return null;
  const [chapters, revisions, sources, spans, candidates] = await Promise.all([
    database.query(`SELECT id, title, chapter_order AS "order", content, content_rich AS "contentRich", version,
      (extract(epoch FROM created_at) * 1000)::bigint AS "createdAt",
      (extract(epoch FROM updated_at) * 1000)::bigint AS "updatedAt",
      last_analyzed_revision_id AS "lastAnalyzedRevisionId",
      (extract(epoch FROM deleted_at) * 1000)::bigint AS "deletedAt",
      active_analysis_source_id AS "activeAnalysisSourceId",
      analyzed_version AS "analyzedVersion",
      workflow_status AS "workflowStatus",
      target_characters AS "targetCharacters",
      (extract(epoch FROM deadline_at) * 1000)::bigint AS "deadlineAt",
      (extract(epoch FROM published_at) * 1000)::bigint AS "publishedAt",
      pov_character AS "povCharacter",
      chapter_goal AS "chapterGoal",
      author_note AS "authorNote",
      hook_note AS "hookNote",
      length(content) AS "characterCount",
      summary_text AS "summaryText",
      summary_source_version AS "summarySourceVersion"
      FROM atlas_manuscript_chapters WHERE project_id = $1 ORDER BY chapter_order`, [id]),
    database.query(`SELECT id, chapter_id AS "chapterId", content, content_rich AS "contentRich",
      title, checksum, version, reason,
      (extract(epoch FROM created_at) * 1000)::bigint AS "createdAt"
      FROM atlas_manuscript_revisions WHERE project_id = $1 ORDER BY created_at`, [id]),
    database.query(`SELECT id, label, kind, text,
      (extract(epoch FROM created_at) * 1000)::bigint AS "createdAt",
      manuscript_chapter_id AS "manuscriptChapterId", manuscript_revision_id AS "manuscriptRevisionId",
      lineage_key AS "lineageKey", state,
      (extract(epoch FROM deactivated_at) * 1000)::bigint AS "deactivatedAt",
      superseded_by_source_id AS "supersededBySourceId", manuscript_version AS "manuscriptVersion"
      FROM atlas2_sources WHERE project_id = $1 ORDER BY created_at`, [id]),
    database.query(`SELECT id, source_id AS "sourceId", span_index AS index, start_offset AS start,
      end_offset AS end, text, hash FROM atlas2_source_spans WHERE project_id = $1 ORDER BY source_id, span_index`, [id]),
    database.query(`SELECT id, kind, title, statement, detail, tags, confidence,
      confidence_source AS "confidenceSource", evidence, status, origin,
      (extract(epoch FROM created_at) * 1000)::bigint AS "createdAt",
      (extract(epoch FROM updated_at) * 1000)::bigint AS "updatedAt",
      evidence_source_ids AS "evidenceSourceIds", revalidation_reason AS "revalidationReason",
      valid_from_chapter_order AS "validFromChapterOrder",
      valid_to_chapter_order AS "validToChapterOrder",
      revealed_at_chapter_order AS "revealedAtChapterOrder",
      known_by_character_ids AS "knownByCharacterIds",
      supersedes_canon_id AS "supersedesCanonId"
      FROM atlas2_canon_candidates WHERE project_id = $1 ORDER BY created_at`, [id]),
  ]);
  const spansBySource = new Map<string, typeof spans.rows>();
  for (const span of spans.rows) {
    const sourceId = String(span.sourceId);
    spansBySource.set(sourceId, (spansBySource.get(sourceId) || []).concat(span));
  }
  return normalizeProject({
    ...result.rows[0].project_state,
    manuscripts: chapters.rows.map((row) => ({
      ...row,
      createdAt: Number(row.createdAt),
      updatedAt: Number(row.updatedAt),
      deletedAt: row.deletedAt == null ? undefined : Number(row.deletedAt),
      deadlineAt: row.deadlineAt == null ? undefined : Number(row.deadlineAt),
      publishedAt: row.publishedAt == null ? undefined : Number(row.publishedAt),
      targetCharacters: row.targetCharacters == null ? undefined : Number(row.targetCharacters),
      characterCount: Number(row.characterCount || 0),
      summary: row.summaryText ? {
        text: String(row.summaryText),
        sourceVersions: [{ chapterId: String(row.id), version: Number(row.summarySourceVersion || row.version) }],
        updatedAt: Number(row.updatedAt),
      } : undefined,
    })),
    manuscriptRevisions: revisions.rows.map((row) => ({ ...row, createdAt: Number(row.createdAt) })),
    sources: sources.rows.map((row) => ({
      ...row,
      createdAt: Number(row.createdAt),
      deactivatedAt: row.deactivatedAt == null ? undefined : Number(row.deactivatedAt),
      spans: spansBySource.get(String(row.id)) || [],
    })),
    candidates: candidates.rows.map((row) => ({
      ...row,
      createdAt: Number(row.createdAt),
      updatedAt: Number(row.updatedAt),
      validFromChapterOrder: row.validFromChapterOrder == null ? undefined : Number(row.validFromChapterOrder),
      validToChapterOrder: row.validToChapterOrder == null ? undefined : Number(row.validToChapterOrder),
      revealedAtChapterOrder: row.revealedAtChapterOrder == null ? undefined : Number(row.revealedAtChapterOrder),
      knownByCharacterIds: Array.isArray(row.knownByCharacterIds) ? row.knownByCharacterIds : [],
      supersedesCanonId: row.supersedesCanonId || undefined,
    })),
  } as Project);
}

export async function getProjectMetadata(id: string): Promise<Project | null> {
  if (!hasPostgres()) {
    const project = await getProject(id);
    return project ? toProjectMetadata(project) : null;
  }
  const database = await db();
  const result = await database.query<{ project_state: Project }>(
    `SELECT project_state FROM atlas_projects WHERE id = $1 AND archived_at IS NULL LIMIT 1`,
    [id],
  );
  if (!result.rows[0]) return null;
  const chapters = await database.query(`SELECT id, title, chapter_order AS "order", version,
      (extract(epoch FROM created_at) * 1000)::bigint AS "createdAt",
      (extract(epoch FROM updated_at) * 1000)::bigint AS "updatedAt",
      last_analyzed_revision_id AS "lastAnalyzedRevisionId",
      (extract(epoch FROM deleted_at) * 1000)::bigint AS "deletedAt",
      active_analysis_source_id AS "activeAnalysisSourceId",
      analyzed_version AS "analyzedVersion",
      workflow_status AS "workflowStatus",
      target_characters AS "targetCharacters",
      (extract(epoch FROM deadline_at) * 1000)::bigint AS "deadlineAt",
      (extract(epoch FROM published_at) * 1000)::bigint AS "publishedAt",
      pov_character AS "povCharacter",
      chapter_goal AS "chapterGoal",
      author_note AS "authorNote",
      hook_note AS "hookNote",
      length(content) AS "characterCount",
      summary_text AS "summaryText",
      summary_source_version AS "summarySourceVersion"
      FROM atlas_manuscript_chapters WHERE project_id = $1 ORDER BY chapter_order`, [id]);
  return toProjectMetadata(normalizeProject({
    ...result.rows[0].project_state,
    manuscripts: chapters.rows.map((row) => ({
      ...row,
      createdAt: Number(row.createdAt),
      updatedAt: Number(row.updatedAt),
      deletedAt: row.deletedAt == null ? undefined : Number(row.deletedAt),
      deadlineAt: row.deadlineAt == null ? undefined : Number(row.deadlineAt),
      publishedAt: row.publishedAt == null ? undefined : Number(row.publishedAt),
      targetCharacters: row.targetCharacters == null ? undefined : Number(row.targetCharacters),
      characterCount: Number(row.characterCount || 0),
      summary: row.summaryText ? {
        text: String(row.summaryText),
        sourceVersions: [{ chapterId: String(row.id), version: Number(row.summarySourceVersion || row.version) }],
        updatedAt: Number(row.updatedAt),
      } : undefined,
    })),
    manuscriptRevisions: [],
    sources: [],
    candidates: [],
  } as Project));
}

export async function getChapterRecord(projectId: string, chapterId: string): Promise<ManuscriptChapter | null> {
  if (!hasPostgres()) {
    const project = await getProject(projectId);
    return project?.manuscripts.find((item) => item.id === chapterId) || null;
  }
  const database = await db();
  const result = await database.query(`SELECT id, title, chapter_order AS "order", content, content_rich AS "contentRich", version,
      (extract(epoch FROM created_at) * 1000)::bigint AS "createdAt",
      (extract(epoch FROM updated_at) * 1000)::bigint AS "updatedAt",
      last_analyzed_revision_id AS "lastAnalyzedRevisionId",
      (extract(epoch FROM deleted_at) * 1000)::bigint AS "deletedAt",
      active_analysis_source_id AS "activeAnalysisSourceId",
      analyzed_version AS "analyzedVersion",
      workflow_status AS "workflowStatus",
      target_characters AS "targetCharacters",
      (extract(epoch FROM deadline_at) * 1000)::bigint AS "deadlineAt",
      (extract(epoch FROM published_at) * 1000)::bigint AS "publishedAt",
      pov_character AS "povCharacter",
      chapter_goal AS "chapterGoal",
      author_note AS "authorNote",
      hook_note AS "hookNote",
      length(content) AS "characterCount",
      summary_text AS "summaryText",
      summary_source_version AS "summarySourceVersion"
      FROM atlas_manuscript_chapters WHERE project_id = $1 AND id = $2 LIMIT 1`, [projectId, chapterId]);
  const row = result.rows[0];
  if (!row) return null;
  return {
    ...row,
    createdAt: Number(row.createdAt),
    updatedAt: Number(row.updatedAt),
    deletedAt: row.deletedAt == null ? undefined : Number(row.deletedAt),
    deadlineAt: row.deadlineAt == null ? undefined : Number(row.deadlineAt),
    publishedAt: row.publishedAt == null ? undefined : Number(row.publishedAt),
    targetCharacters: row.targetCharacters == null ? undefined : Number(row.targetCharacters),
    characterCount: Number(row.characterCount || 0),
    summary: row.summaryText ? {
      text: String(row.summaryText),
      sourceVersions: [{ chapterId: String(row.id), version: Number(row.summarySourceVersion || row.version) }],
      updatedAt: Number(row.updatedAt),
    } : undefined,
  } as ManuscriptChapter;
}

export async function listProjects(externalUserId?: string): Promise<ProjectSummary[]> {
  if (!hasPostgres()) {
    await ensureDir();
    const files = (await readdir(DATA_DIR).catch(() => [])).filter((file) => file.endsWith(".json") && !file.endsWith(".vectors.json"));
    const projects = await Promise.all(files.map(async (file) => {
      try { return normalizeProject(JSON.parse(await readFile(join(DATA_DIR, file), "utf8")) as Project); }
      catch { return null; }
    }));
    return projects
      .filter((project): project is Project => project != null && !project.archivedAt)
      .map((project) => summary(project)).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  if (!externalUserId) return [];
  const userId = await internalUserId(externalUserId);
  return withAtlas2User(userId, async (client) => {
    const result = await client.query<{
      project_state: Project;
      role: AtlasProjectRole;
      source_count: string;
      canon_count: string;
      manuscript_count: string;
      character_count: string;
      pending_count: string;
      revalidation_count: string;
      recent_chapter_title: string | null;
      recent_chapter_id: string | null;
    }>(
      `SELECT p.project_state, m.role,
         (SELECT COUNT(*)::text FROM atlas2_sources s WHERE s.project_id = p.id) AS source_count,
         (SELECT COUNT(*)::text FROM atlas2_canon_candidates c WHERE c.project_id = p.id AND c.status = 'approved') AS canon_count,
         (SELECT COUNT(*)::text FROM atlas_manuscript_chapters ch WHERE ch.project_id = p.id AND ch.deleted_at IS NULL) AS manuscript_count,
         (SELECT COALESCE(SUM(length(ch.content)), 0)::text FROM atlas_manuscript_chapters ch WHERE ch.project_id = p.id AND ch.deleted_at IS NULL) AS character_count,
         (SELECT COUNT(*)::text FROM atlas2_canon_candidates c WHERE c.project_id = p.id AND c.status = 'pending') AS pending_count,
         (SELECT COUNT(*)::text FROM atlas2_canon_candidates c WHERE c.project_id = p.id AND c.status = 'needs_revalidation') AS revalidation_count,
         (SELECT ch.title FROM atlas_manuscript_chapters ch WHERE ch.project_id = p.id AND ch.deleted_at IS NULL ORDER BY ch.updated_at DESC LIMIT 1) AS recent_chapter_title,
         (SELECT ch.id FROM atlas_manuscript_chapters ch WHERE ch.project_id = p.id AND ch.deleted_at IS NULL ORDER BY ch.updated_at DESC LIMIT 1) AS recent_chapter_id
       FROM atlas_projects p
       JOIN atlas2_project_memberships m ON m.project_id = p.id
       WHERE m.user_id = $1 AND p.archived_at IS NULL ORDER BY p.updated_at DESC`,
      [userId],
    );
    return result.rows.map((row) => ({
      ...summary(normalizeProject(row.project_state), row.role),
      sourceCount: Number(row.source_count),
      canonCount: Number(row.canon_count),
      manuscriptCount: Number(row.manuscript_count),
      characterCount: Number(row.character_count),
      pendingCanonCount: Number(row.pending_count),
      revalidationCount: Number(row.revalidation_count),
      recentChapterTitle: row.recent_chapter_title || undefined,
      recentChapterId: row.recent_chapter_id || undefined,
    }));
  });
}

export async function listArchivedProjects(externalUserId?: string): Promise<ProjectSummary[]> {
  if (!hasPostgres()) {
    await ensureDir();
    const files = (await readdir(DATA_DIR).catch(() => [])).filter((file) => file.endsWith(".json") && !file.endsWith(".vectors.json"));
    const projects = await Promise.all(files.map(async (file) => {
      try { return normalizeProject(JSON.parse(await readFile(join(DATA_DIR, file), "utf8")) as Project); }
      catch { return null; }
    }));
    return projects
      .filter((project): project is Project => project != null && isArchiveRestorable(project.archivedAt))
      .map((project) => summary(project))
      .sort((a, b) => (b.archivedAt || 0) - (a.archivedAt || 0));
  }
  if (!externalUserId) return [];
  const userId = await internalUserId(externalUserId);
  return withAtlas2User(userId, async (client) => {
    const result = await client.query<{ project_state: Project; role: AtlasProjectRole; archived_at: Date }>(
      `SELECT p.project_state, m.role, p.archived_at
       FROM atlas_projects p
       JOIN atlas2_project_memberships m ON m.project_id = p.id
       WHERE m.user_id = $1 AND p.archived_at IS NOT NULL AND p.archived_at > NOW() - INTERVAL '30 days'
       ORDER BY p.archived_at DESC`,
      [userId],
    );
    return result.rows.map((row) => ({
      ...summary(normalizeProject({ ...row.project_state, archivedAt: row.archived_at.getTime() }), row.role),
      archivedAt: row.archived_at.getTime(),
    }));
  });
}

export type VecStore = { model: string; items: Record<string, { vec: number[]; hash: string }> };
function vecPath(id: string) { return join(DATA_DIR, `${id}.vectors.json`); }
const vecCache = new Map<string, { mtimeMs: number; store: VecStore }>();

export async function loadVectors(id: string): Promise<VecStore> {
  try {
    const fileStat = await stat(vecPath(id));
    const cached = vecCache.get(id);
    if (cached?.mtimeMs === fileStat.mtimeMs) return cached.store;
    const parsed = JSON.parse(await readFile(vecPath(id), "utf8")) as VecStore;
    if (parsed?.items) { vecCache.set(id, { mtimeMs: fileStat.mtimeMs, store: parsed }); return parsed; }
  } catch { /* no vector cache */ }
  return { model: "", items: {} };
}

export async function saveVectors(id: string, store: VecStore) {
  await ensureDir();
  await writeFile(vecPath(id), JSON.stringify(store), "utf8");
  try { vecCache.set(id, { mtimeMs: (await stat(vecPath(id))).mtimeMs, store }); }
  catch { vecCache.delete(id); }
}
