import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { atlas2DataDir, hasAtlas2Postgres, newId } from "./store";
import { selectedTextHash } from "./checksum";
import type { AssistSnapshot, ManuscriptAssistAction } from "./types";

export type StoredAssistSnapshot = AssistSnapshot & {
  alternatives: string[];
};

const TTL_MS = 30 * 60 * 1000;

function assistDir() {
  return join(atlas2DataDir(), "assist");
}

function assistPath(id: string) {
  return join(assistDir(), `${id}.json`);
}

async function db() {
  const { Pool } = await import("pg");
  return new Pool({ connectionString: process.env.DATABASE_URL });
}

export async function createAssistSnapshot(input: {
  projectId: string;
  chapterId: string;
  chapterVersion: number;
  selectionStart: number;
  selectionEnd: number;
  selectedText: string;
  action: ManuscriptAssistAction;
  alternatives: string[];
}): Promise<StoredAssistSnapshot> {
  const now = Date.now();
  const snapshot: StoredAssistSnapshot = {
    suggestionId: newId("sug"),
    projectId: input.projectId,
    chapterId: input.chapterId,
    chapterVersion: input.chapterVersion,
    selectionStart: input.selectionStart,
    selectionEnd: input.selectionEnd,
    selectedText: input.selectedText,
    selectedTextHash: selectedTextHash(input.selectedText),
    action: input.action,
    createdAt: now,
    expiresAt: now + TTL_MS,
    alternatives: input.alternatives,
  };
  if (hasAtlas2Postgres()) {
    const pool = await db();
    try {
      await pool.query(
        `INSERT INTO atlas2_assist_snapshots
         (suggestion_id, project_id, chapter_id, chapter_version, selection_start, selection_end,
          selected_text, selected_text_hash, action, alternatives, created_at, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb, to_timestamp($11 / 1000.0), to_timestamp($12 / 1000.0))`,
        [
          snapshot.suggestionId, snapshot.projectId, snapshot.chapterId, snapshot.chapterVersion,
          snapshot.selectionStart, snapshot.selectionEnd, snapshot.selectedText, snapshot.selectedTextHash,
          snapshot.action, JSON.stringify(snapshot.alternatives), snapshot.createdAt, snapshot.expiresAt,
        ],
      );
    } finally {
      await pool.end();
    }
    return snapshot;
  }
  await mkdir(assistDir(), { recursive: true });
  await writeFile(assistPath(snapshot.suggestionId), JSON.stringify(snapshot), "utf8");
  return snapshot;
}

export async function getAssistSnapshot(projectId: string, suggestionId: string): Promise<StoredAssistSnapshot | null> {
  if (hasAtlas2Postgres()) {
    const pool = await db();
    try {
      const result = await pool.query(
        `SELECT suggestion_id, project_id, chapter_id, chapter_version, selection_start, selection_end,
                selected_text, selected_text_hash, action, alternatives,
                (extract(epoch FROM created_at) * 1000)::bigint AS created_at,
                (extract(epoch FROM expires_at) * 1000)::bigint AS expires_at
         FROM atlas2_assist_snapshots WHERE project_id = $1 AND suggestion_id = $2 LIMIT 1`,
        [projectId, suggestionId],
      );
      const row = result.rows[0];
      if (!row) return null;
      return {
        suggestionId: String(row.suggestion_id),
        projectId: String(row.project_id),
        chapterId: String(row.chapter_id),
        chapterVersion: Number(row.chapter_version),
        selectionStart: Number(row.selection_start),
        selectionEnd: Number(row.selection_end),
        selectedText: String(row.selected_text),
        selectedTextHash: String(row.selected_text_hash),
        action: row.action as ManuscriptAssistAction,
        createdAt: Number(row.created_at),
        expiresAt: Number(row.expires_at),
        alternatives: Array.isArray(row.alternatives) ? row.alternatives : [],
      };
    } finally {
      await pool.end();
    }
  }
  try {
    const snapshot = JSON.parse(await readFile(assistPath(suggestionId), "utf8")) as StoredAssistSnapshot;
    if (snapshot.projectId !== projectId) return null;
    return snapshot;
  } catch {
    return null;
  }
}

export async function deleteAssistSnapshot(suggestionId: string): Promise<void> {
  if (hasAtlas2Postgres()) {
    const pool = await db();
    try {
      await pool.query(`DELETE FROM atlas2_assist_snapshots WHERE suggestion_id = $1`, [suggestionId]);
    } finally {
      await pool.end();
    }
    return;
  }
  await unlink(assistPath(suggestionId)).catch(() => undefined);
}

export function publicAssistSnapshot(snapshot: StoredAssistSnapshot): AssistSnapshot {
  const { alternatives: _hidden, ...rest } = snapshot;
  void _hidden;
  return rest;
}
