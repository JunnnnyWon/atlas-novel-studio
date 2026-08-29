import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { selectedTextHash } from "./checksum";
import { atlas2DataDir, hasAtlas2Postgres, newId } from "./store";

export type ManuscriptNoteKind = "comment" | "suggestion";
export type ManuscriptNoteStatus = "open" | "accepted" | "dismissed";

export type ManuscriptNote = {
  id: string;
  projectId: string;
  chapterId: string;
  start: number;
  end: number;
  paragraphIndex?: number;
  kind: ManuscriptNoteKind;
  body: string;
  selectedText: string;
  selectedTextHash: string;
  chapterVersion: number;
  status: ManuscriptNoteStatus;
  authorId: string;
  createdAt: number;
  updatedAt: number;
};

export type AuditAction =
  | "canon.approve"
  | "canon.reject"
  | "canon.retire"
  | "assist.apply"
  | "note.accept"
  | "review.report";

export type AuditEvent = {
  id: string;
  projectId: string;
  actorId: string;
  action: AuditAction;
  candidateId?: string;
  chapterId?: string;
  rangeHash?: string;
  createdAt: number;
};

async function db() {
  const { Pool } = await import("pg");
  return new Pool({ connectionString: process.env.DATABASE_URL });
}

function notesPath(projectId: string) {
  return join(atlas2DataDir(), "notes", `${projectId}.json`);
}

function auditPath(projectId: string) {
  return join(atlas2DataDir(), "audit", `${projectId}.json`);
}

async function readJsonFile<T>(path: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return fallback;
  }
}

async function writeJsonFile(path: string, value: unknown) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(value, null, 2), "utf8");
}

function rowToNote(row: Record<string, unknown>): ManuscriptNote {
  return {
    id: String(row.id),
    projectId: String(row.projectId ?? row.project_id),
    chapterId: String(row.chapterId ?? row.chapter_id),
    start: Number(row.start ?? row.start_offset),
    end: Number(row.end ?? row.end_offset),
    paragraphIndex: row.paragraphIndex == null && row.paragraph_index == null
      ? undefined
      : Number(row.paragraphIndex ?? row.paragraph_index),
    kind: (row.kind as ManuscriptNoteKind) || "comment",
    body: String(row.body || ""),
    selectedText: String(row.selectedText ?? row.selected_text ?? ""),
    selectedTextHash: String(row.selectedTextHash ?? row.selected_text_hash ?? ""),
    chapterVersion: Number(row.chapterVersion ?? row.chapter_version ?? 1),
    status: (row.status as ManuscriptNoteStatus) || "open",
    authorId: String(row.authorId ?? row.author_id),
    createdAt: Number(row.createdAt ?? row.created_at),
    updatedAt: Number(row.updatedAt ?? row.updated_at),
  };
}

function rowToAudit(row: Record<string, unknown>): AuditEvent {
  return {
    id: String(row.id),
    projectId: String(row.projectId ?? row.project_id),
    actorId: String(row.actorId ?? row.actor_id),
    action: row.action as AuditAction,
    candidateId: row.candidateId || row.candidate_id ? String(row.candidateId ?? row.candidate_id) : undefined,
    chapterId: row.chapterId || row.chapter_id ? String(row.chapterId ?? row.chapter_id) : undefined,
    rangeHash: row.rangeHash || row.range_hash ? String(row.rangeHash ?? row.range_hash) : undefined,
    createdAt: Number(row.createdAt ?? row.created_at),
  };
}

export function paragraphIndexFromOffset(content: string, start: number): number {
  const prefix = content.slice(0, Math.max(0, start));
  return prefix.split(/\n{2,}/).length - 1;
}

export async function listManuscriptNotes(projectId: string, chapterId?: string): Promise<ManuscriptNote[]> {
  if (hasAtlas2Postgres()) {
    const pool = await db();
    try {
      const result = chapterId
        ? await pool.query(
          `SELECT id, project_id AS "projectId", chapter_id AS "chapterId", start_offset AS start, end_offset AS "end",
            paragraph_index AS "paragraphIndex", kind, body, selected_text AS "selectedText",
            selected_text_hash AS "selectedTextHash", chapter_version AS "chapterVersion", status,
            author_id AS "authorId", (extract(epoch FROM created_at) * 1000)::bigint AS "createdAt",
            (extract(epoch FROM updated_at) * 1000)::bigint AS "updatedAt"
           FROM atlas2_manuscript_notes WHERE project_id = $1 AND chapter_id = $2
           ORDER BY created_at DESC`,
          [projectId, chapterId],
        )
        : await pool.query(
          `SELECT id, project_id AS "projectId", chapter_id AS "chapterId", start_offset AS start, end_offset AS "end",
            paragraph_index AS "paragraphIndex", kind, body, selected_text AS "selectedText",
            selected_text_hash AS "selectedTextHash", chapter_version AS "chapterVersion", status,
            author_id AS "authorId", (extract(epoch FROM created_at) * 1000)::bigint AS "createdAt",
            (extract(epoch FROM updated_at) * 1000)::bigint AS "updatedAt"
           FROM atlas2_manuscript_notes WHERE project_id = $1
           ORDER BY created_at DESC LIMIT 200`,
          [projectId],
        );
      return result.rows.map((row) => rowToNote(row));
    } finally {
      await pool.end();
    }
  }
  const notes = await readJsonFile<ManuscriptNote[]>(notesPath(projectId), []);
  return (chapterId ? notes.filter((note) => note.chapterId === chapterId) : notes)
    .slice()
    .sort((a, b) => b.createdAt - a.createdAt);
}

export async function createManuscriptNote(input: {
  projectId: string;
  chapterId: string;
  start: number;
  end: number;
  kind: ManuscriptNoteKind;
  body: string;
  selectedText: string;
  chapterVersion: number;
  authorId: string;
  content: string;
}): Promise<ManuscriptNote> {
  const now = Date.now();
  const note: ManuscriptNote = {
    id: newId("note"),
    projectId: input.projectId,
    chapterId: input.chapterId,
    start: input.start,
    end: input.end,
    paragraphIndex: paragraphIndexFromOffset(input.content, input.start),
    kind: input.kind,
    body: input.body.trim().slice(0, 4_000),
    selectedText: input.selectedText,
    selectedTextHash: selectedTextHash(input.selectedText),
    chapterVersion: input.chapterVersion,
    status: "open",
    authorId: input.authorId,
    createdAt: now,
    updatedAt: now,
  };
  if (hasAtlas2Postgres()) {
    const pool = await db();
    try {
      await pool.query(
        `INSERT INTO atlas2_manuscript_notes
         (id, project_id, chapter_id, start_offset, end_offset, paragraph_index, kind, body,
          selected_text, selected_text_hash, chapter_version, status, author_id, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, to_timestamp($14 / 1000.0), to_timestamp($15 / 1000.0))`,
        [
          note.id, note.projectId, note.chapterId, note.start, note.end, note.paragraphIndex ?? 0,
          note.kind, note.body, note.selectedText, note.selectedTextHash, note.chapterVersion,
          note.status, note.authorId, note.createdAt, note.updatedAt,
        ],
      );
    } finally {
      await pool.end();
    }
    return note;
  }
  const notes = await readJsonFile<ManuscriptNote[]>(notesPath(note.projectId), []);
  notes.push(note);
  await writeJsonFile(notesPath(note.projectId), notes);
  return note;
}

export async function getManuscriptNote(projectId: string, noteId: string): Promise<ManuscriptNote | null> {
  const notes = await listManuscriptNotes(projectId);
  return notes.find((note) => note.id === noteId) || null;
}

export async function updateManuscriptNoteStatus(
  projectId: string,
  noteId: string,
  status: ManuscriptNoteStatus,
): Promise<ManuscriptNote | null> {
  const now = Date.now();
  if (hasAtlas2Postgres()) {
    const pool = await db();
    try {
      const result = await pool.query(
        `UPDATE atlas2_manuscript_notes SET status = $3, updated_at = to_timestamp($4 / 1000.0)
         WHERE project_id = $1 AND id = $2
         RETURNING id, project_id AS "projectId", chapter_id AS "chapterId", start_offset AS start, end_offset AS "end",
           paragraph_index AS "paragraphIndex", kind, body, selected_text AS "selectedText",
           selected_text_hash AS "selectedTextHash", chapter_version AS "chapterVersion", status,
           author_id AS "authorId", (extract(epoch FROM created_at) * 1000)::bigint AS "createdAt",
           (extract(epoch FROM updated_at) * 1000)::bigint AS "updatedAt"`,
        [projectId, noteId, status, now],
      );
      return result.rows[0] ? rowToNote(result.rows[0]) : null;
    } finally {
      await pool.end();
    }
  }
  const notes = await readJsonFile<ManuscriptNote[]>(notesPath(projectId), []);
  const index = notes.findIndex((note) => note.id === noteId);
  if (index < 0) return null;
  notes[index] = { ...notes[index], status, updatedAt: now };
  await writeJsonFile(notesPath(projectId), notes);
  return notes[index];
}

export async function listAuditEvents(projectId: string, limit = 40): Promise<AuditEvent[]> {
  const cap = Math.min(Math.max(limit, 1), 100);
  if (hasAtlas2Postgres()) {
    const pool = await db();
    try {
      const result = await pool.query(
        `SELECT id, project_id AS "projectId", actor_id AS "actorId", action,
          candidate_id AS "candidateId", chapter_id AS "chapterId", range_hash AS "rangeHash",
          (extract(epoch FROM created_at) * 1000)::bigint AS "createdAt"
         FROM atlas2_audit_events WHERE project_id = $1
         ORDER BY created_at DESC LIMIT $2`,
        [projectId, cap],
      );
      return result.rows.map((row) => rowToAudit(row));
    } finally {
      await pool.end();
    }
  }
  const events = await readJsonFile<AuditEvent[]>(auditPath(projectId), []);
  return events.slice().sort((a, b) => b.createdAt - a.createdAt).slice(0, cap);
}

export async function recordAuditEvent(input: Omit<AuditEvent, "id" | "createdAt">): Promise<AuditEvent> {
  const event: AuditEvent = {
    id: newId("aud"),
    createdAt: Date.now(),
    ...input,
  };
  if (hasAtlas2Postgres()) {
    const pool = await db();
    try {
      await pool.query(
        `INSERT INTO atlas2_audit_events
         (id, project_id, actor_id, action, candidate_id, chapter_id, range_hash, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7, to_timestamp($8 / 1000.0))`,
        [
          event.id, event.projectId, event.actorId, event.action,
          event.candidateId || null, event.chapterId || null, event.rangeHash || null, event.createdAt,
        ],
      );
    } finally {
      await pool.end();
    }
    return event;
  }
  const events = await readJsonFile<AuditEvent[]>(auditPath(event.projectId), []);
  events.push(event);
  await writeJsonFile(auditPath(event.projectId), events.slice(-200));
  return event;
}

export function auditContainsManuscriptBody(event: AuditEvent, markers: string[]): boolean {
  const blob = JSON.stringify(event);
  return markers.some((marker) => marker && blob.includes(marker));
}
