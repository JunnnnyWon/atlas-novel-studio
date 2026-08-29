import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { atlas2DataDir, hasAtlas2Postgres, newId } from "./store";
import { manuscriptChecksum } from "./checksum";
import { recoveryDraftEnabled } from "./flags";
import type { ManuscriptRichContent, RecoveryDraft, RecoveryDraftStatus } from "./types";

function recoveryDir(projectId: string) {
  return join(atlas2DataDir(), "recovery", projectId);
}

function recoveryPath(projectId: string, id: string) {
  return join(recoveryDir(projectId), `${id}.json`);
}

async function db() {
  const { Pool } = await import("pg");
  return new Pool({ connectionString: process.env.DATABASE_URL });
}

export type RecoveryDraftInput = {
  projectId: string;
  chapterId: string;
  actorId: string;
  deviceId?: string;
  baseVersion: number;
  serverVersion: number;
  title: string;
  content: string;
  contentRich: ManuscriptRichContent | null;
};

export async function createRecoveryDraft(input: RecoveryDraftInput): Promise<RecoveryDraft> {
  const draft: RecoveryDraft = {
    id: newId("rcv"),
    projectId: input.projectId,
    chapterId: input.chapterId,
    actorId: input.actorId,
    deviceId: input.deviceId,
    baseVersion: input.baseVersion,
    serverVersion: input.serverVersion,
    title: input.title,
    content: input.content,
    contentRich: input.contentRich,
    checksum: manuscriptChecksum(input.content, input.contentRich),
    status: "open",
    createdAt: Date.now(),
  };
  if (hasAtlas2Postgres()) {
    const pool = await db();
    try {
      await pool.query(
        `INSERT INTO atlas2_recovery_drafts
         (id, project_id, chapter_id, actor_id, device_id, base_version, server_version, title, content, content_rich, checksum, status, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,'open', to_timestamp($12 / 1000.0))`,
        [draft.id, draft.projectId, draft.chapterId, draft.actorId, draft.deviceId || null, draft.baseVersion,
          draft.serverVersion, draft.title, draft.content, draft.contentRich ? JSON.stringify(draft.contentRich) : null,
          draft.checksum, draft.createdAt],
      );
    } finally {
      await pool.end();
    }
    return draft;
  }
  await mkdir(recoveryDir(input.projectId), { recursive: true });
  await writeFile(recoveryPath(input.projectId, draft.id), JSON.stringify(draft), "utf8");
  return draft;
}

function rowToDraft(row: Record<string, unknown>): RecoveryDraft {
  return {
    id: String(row.id),
    projectId: String(row.project_id || row.projectId),
    chapterId: String(row.chapter_id || row.chapterId),
    actorId: String(row.actor_id || row.actorId),
    deviceId: row.device_id ? String(row.device_id) : undefined,
    baseVersion: Number(row.base_version ?? row.baseVersion),
    serverVersion: Number(row.server_version ?? row.serverVersion),
    title: String(row.title),
    content: String(row.content),
    contentRich: (row.content_rich ?? row.contentRich ?? null) as RecoveryDraft["contentRich"],
    checksum: String(row.checksum),
    status: String(row.status) as RecoveryDraftStatus,
    createdAt: Number(row.created_at ?? row.createdAt),
    resolvedAt: row.resolved_at || row.resolvedAt ? Number(row.resolved_at ?? row.resolvedAt) : undefined,
  };
}

export async function listRecoveryDrafts(projectId: string, status: RecoveryDraftStatus = "open"): Promise<RecoveryDraft[]> {
  if (hasAtlas2Postgres()) {
    const pool = await db();
    try {
      const result = await pool.query(
        `SELECT id, project_id, chapter_id, actor_id, device_id, base_version, server_version, title, content,
                content_rich, checksum, status,
                (extract(epoch FROM created_at) * 1000)::bigint AS created_at,
                (extract(epoch FROM resolved_at) * 1000)::bigint AS resolved_at
         FROM atlas2_recovery_drafts WHERE project_id = $1 AND status = $2 ORDER BY created_at DESC`,
        [projectId, status],
      );
      return result.rows.map(rowToDraft);
    } finally {
      await pool.end();
    }
  }
  const files = await readdir(recoveryDir(projectId)).catch(() => []);
  const drafts: RecoveryDraft[] = [];
  for (const file of files.filter((name) => name.endsWith(".json"))) {
    try {
      const draft = JSON.parse(await readFile(join(recoveryDir(projectId), file), "utf8")) as RecoveryDraft;
      if (draft.status === status) drafts.push(draft);
    } catch {
      /* skip unreadable recovery file */
    }
  }
  return drafts.sort((a, b) => b.createdAt - a.createdAt);
}

export async function getRecoveryDraft(projectId: string, id: string): Promise<RecoveryDraft | null> {
  if (hasAtlas2Postgres()) {
    const pool = await db();
    try {
      const result = await pool.query(
        `SELECT id, project_id, chapter_id, actor_id, device_id, base_version, server_version, title, content,
                content_rich, checksum, status,
                (extract(epoch FROM created_at) * 1000)::bigint AS created_at,
                (extract(epoch FROM resolved_at) * 1000)::bigint AS resolved_at
         FROM atlas2_recovery_drafts WHERE project_id = $1 AND id = $2 LIMIT 1`,
        [projectId, id],
      );
      return result.rows[0] ? rowToDraft(result.rows[0]) : null;
    } finally {
      await pool.end();
    }
  }
  try {
    return JSON.parse(await readFile(recoveryPath(projectId, id), "utf8")) as RecoveryDraft;
  } catch {
    return null;
  }
}

export async function resolveRecoveryDraft(
  projectId: string,
  id: string,
  status: Exclude<RecoveryDraftStatus, "open">,
): Promise<RecoveryDraft | null> {
  const draft = await getRecoveryDraft(projectId, id);
  if (!draft) return null;
  const next = { ...draft, status, resolvedAt: Date.now() };
  if (hasAtlas2Postgres()) {
    const pool = await db();
    try {
      await pool.query(
        `UPDATE atlas2_recovery_drafts SET status = $3, resolved_at = to_timestamp($4 / 1000.0) WHERE project_id = $1 AND id = $2`,
        [projectId, id, status, next.resolvedAt],
      );
    } finally {
      await pool.end();
    }
    return next;
  }
  await writeFile(recoveryPath(projectId, id), JSON.stringify(next), "utf8");
  return next;
}

export async function discardRecoveryDraft(projectId: string, id: string): Promise<boolean> {
  const resolved = await resolveRecoveryDraft(projectId, id, "discarded");
  return Boolean(resolved);
}

export function recoveryFeatureOn() {
  return recoveryDraftEnabled();
}
