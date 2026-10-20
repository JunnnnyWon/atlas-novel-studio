import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable, Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { runExtract } from "./ai";
import { inferGenre } from "./engine";
import { extractFailureMessage } from "./novel-import";
import { manuscriptFormatError } from "./manuscript-formats";
import { attachSourceLifecycle } from "./source-lifecycle";
import { atlas2Database, atlas2DataDir, getProject, internalUserId, newId, withAtlas2User } from "./store";
import { buildSource, extractFile, MANUSCRIPT_FILE_PATTERN, MAX_MANUSCRIPT_CHARS, sourceOrdinalFromId, suggestManuscriptTitles } from "./text";
import type { ManuscriptRevision, Source, SourceKind } from "./types";

export const MAX_IMPORT_FILES = 50;
export const MAX_IMPORT_BYTES = 200 * 1024 * 1024;
export const MAX_IMPORT_CHARACTERS = 5_000_000;
export const IMPORT_LEASE_SECONDS = 600;

export type ImportDestination = "manuscript" | "sources";
export type ImportBatchStatus = "receiving" | "queued" | "processing" | "ready" | "partial" | "failed" | "canceled";
export type ImportItemInput = {
  filename: string;
  title?: string;
  size: number;
  contentType?: string;
  sha256: string;
  order: number;
  forceDuplicate?: boolean;
};
export type ImportItem = {
  id: string;
  batchId: string;
  projectId: string;
  order: number;
  filename: string;
  title: string;
  size: number;
  contentType: string;
  sha256: string;
  uploadStatus: string;
  importStatus: string;
  analysisStatus: string;
  characterCount: number;
  targetId: string | null;
  retryCount: number;
  analysisRetryCount: number;
  error: string | null;
  analysisError: string | null;
};
export type ImportBatch = {
  id: string;
  projectId: string;
  destination: ImportDestination;
  status: ImportBatchStatus;
  totalFiles: number;
  totalBytes: number;
  totalCharacters: number;
  completedFiles: number;
  failedFiles: number;
  createdAt: number;
  updatedAt: number;
  items: ImportItem[];
};

export function validateImportItems(items: ImportItemInput[]) {
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_IMPORT_FILES) {
    throw new Error(`파일은 한 번에 1개부터 ${MAX_IMPORT_FILES}개까지 가져올 수 있습니다.`);
  }
  const orders = new Set<number>();
  let total = 0;
  for (const item of items) {
    if (!MANUSCRIPT_FILE_PATTERN.test(item.filename)) throw new Error(manuscriptFormatError(item.filename));
    if (!Number.isSafeInteger(item.size) || item.size < 1 || item.size > MAX_IMPORT_BYTES) throw new Error(`${item.filename}: 파일 크기가 올바르지 않습니다.`);
    if (!/^[a-f0-9]{64}$/i.test(item.sha256)) throw new Error(`${item.filename}: 파일 해시가 올바르지 않습니다.`);
    if (!Number.isInteger(item.order) || item.order < 0 || orders.has(item.order)) throw new Error("파일 순서가 올바르지 않습니다.");
    orders.add(item.order);
    total += item.size;
  }
  if (total > MAX_IMPORT_BYTES) throw new Error("한 번에 가져올 수 있는 파일의 전체 크기는 200MB입니다.");
  return total;
}

export function encodeImportTargetIds(ids: string[]): string {
  return ids.filter(Boolean).join(",");
}

export function splitImportTargetIds(value: string | null | undefined): string[] {
  return String(value || "").split(",").map((id) => id.trim()).filter(Boolean);
}

function itemFromRow(row: Record<string, unknown>): ImportItem {
  return {
    id: String(row.id), batchId: String(row.batch_id), projectId: String(row.project_id),
    order: Number(row.item_order), filename: String(row.filename), title: String(row.title),
    size: Number(row.size_bytes), contentType: String(row.content_type), sha256: String(row.sha256),
    uploadStatus: String(row.upload_status), importStatus: String(row.import_status), analysisStatus: String(row.analysis_status),
    characterCount: Number(row.character_count), targetId: row.target_id ? String(row.target_id) : null,
    retryCount: Number(row.retry_count), analysisRetryCount: Number(row.analysis_retry_count),
    error: row.error ? String(row.error) : null, analysisError: row.analysis_error ? String(row.analysis_error) : null,
  };
}

function batchFromRows(row: Record<string, unknown>, items: Record<string, unknown>[]): ImportBatch {
  return {
    id: String(row.id), projectId: String(row.project_id), destination: row.destination as ImportDestination,
    status: row.status as ImportBatchStatus, totalFiles: Number(row.total_files), totalBytes: Number(row.total_bytes),
    totalCharacters: Number(row.total_characters), completedFiles: Number(row.completed_files), failedFiles: Number(row.failed_files),
    createdAt: new Date(String(row.created_at)).getTime(), updatedAt: new Date(String(row.updated_at)).getTime(),
    items: items.map(itemFromRow),
  };
}

export async function createImportBatch(projectId: string, externalUserId: string, destination: ImportDestination, items: ImportItemInput[]) {
  if (destination !== "manuscript" && destination !== "sources") throw new Error("가져오기 대상을 선택하세요.");
  const totalBytes = validateImportItems(items);
  const userId = await internalUserId(externalUserId);
  const batchId = newId("batch");
  await withAtlas2User(userId, async (client) => {
    await client.query(
      `INSERT INTO atlas2_import_batches (id, project_id, destination, status, total_files, total_bytes, created_by)
       VALUES ($1, $2, $3, 'receiving', $4, $5, $6)`,
      [batchId, projectId, destination, items.length, totalBytes, userId],
    );
    for (const item of items) {
      const itemId = newId("item");
      await client.query(
        `INSERT INTO atlas2_import_items
         (id, batch_id, project_id, item_order, filename, title, size_bytes, content_type, sha256, force_duplicate)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, LOWER($9), $10)`,
        [itemId, batchId, projectId, item.order, item.filename.slice(0, 255),
          (item.title || item.filename.replace(/\.[^.]+$/, "")).trim().slice(0, 120), item.size,
          item.contentType || "application/octet-stream", item.sha256, Boolean(item.forceDuplicate)],
      );
    }
  });
  return getImportBatch(projectId, batchId, externalUserId);
}

export async function listImportBatches(projectId: string, externalUserId: string) {
  const userId = await internalUserId(externalUserId);
  return withAtlas2User(userId, async (client) => {
    const batches = await client.query(`SELECT * FROM atlas2_import_batches WHERE project_id = $1 ORDER BY created_at DESC LIMIT 20`, [projectId]);
    const result: ImportBatch[] = [];
    for (const batch of batches.rows) {
      const items = await client.query(`SELECT * FROM atlas2_import_items WHERE batch_id = $1 ORDER BY item_order`, [batch.id]);
      result.push(batchFromRows(batch, items.rows));
    }
    return result;
  });
}

export async function getImportBatch(projectId: string, batchId: string, externalUserId: string) {
  const userId = await internalUserId(externalUserId);
  return withAtlas2User(userId, async (client) => {
    const batch = await client.query(`SELECT * FROM atlas2_import_batches WHERE id = $1 AND project_id = $2`, [batchId, projectId]);
    if (!batch.rows[0]) return null;
    const items = await client.query(`SELECT * FROM atlas2_import_items WHERE batch_id = $1 ORDER BY item_order`, [batchId]);
    return batchFromRows(batch.rows[0], items.rows);
  });
}

function objectStorage() {
  const bucket = process.env.ATLAS_OBJECT_STORAGE_BUCKET?.trim();
  if (!bucket) return null;
  return {
    bucket,
    client: new S3Client({
      endpoint: process.env.ATLAS_OBJECT_STORAGE_ENDPOINT,
      region: process.env.ATLAS_OBJECT_STORAGE_REGION || "us-east-1",
      forcePathStyle: process.env.ATLAS_OBJECT_STORAGE_FORCE_PATH_STYLE === "true",
    }),
  };
}

function extension(filename: string) {
  const match = filename.toLowerCase().match(/\.(txt|md|markdown|docx|pdf|hwpx)$/);
  return match?.[1] === "markdown" ? "md" : match?.[1] || "bin";
}

function importObjectKey(projectId: string, batchId: string, itemId: string, filename: string) {
  return `atlas2/projects/${projectId}/imports/${batchId}/${itemId}.${extension(filename)}`;
}

export async function uploadImportItem(projectId: string, batchId: string, itemId: string, externalUserId: string, body: ReadableStream<Uint8Array> | null, contentLength: number) {
  if (!body) throw new Error("업로드할 파일 내용이 없습니다.");
  const userId = await internalUserId(externalUserId);
  const item = await withAtlas2User(userId, async (client) => {
    const found = await client.query(`SELECT * FROM atlas2_import_items WHERE id = $1 AND batch_id = $2 AND project_id = $3`, [itemId, batchId, projectId]);
    const row = found.rows[0];
    if (!row) throw new Error("가져오기 파일을 찾을 수 없습니다.");
    if (Number(row.size_bytes) !== contentLength) throw new Error("선택한 파일의 크기가 처음 목록과 다릅니다.");
    await client.query(`UPDATE atlas2_import_items SET upload_status = 'uploading', error = NULL, updated_at = NOW() WHERE id = $1`, [itemId]);
    return row;
  });
  const key = importObjectKey(projectId, batchId, itemId, String(item.filename));
  const hash = createHash("sha256");
  let bytes = 0;
  const meter = new Transform({ transform(chunk, _encoding, callback) { bytes += chunk.length; hash.update(chunk); callback(null, chunk); } });
  const source = Readable.fromWeb(body as import("node:stream/web").ReadableStream<Uint8Array>);
  const storage = objectStorage();
  if (storage) {
    const measured = source.pipe(meter);
    await storage.client.send(new PutObjectCommand({ Bucket: storage.bucket, Key: key, Body: measured,
      ContentLength: contentLength, ContentType: String(item.content_type) }));
  } else {
    const path = join(atlas2DataDir(), "imports", key);
    await mkdir(join(path, ".."), { recursive: true });
    const chunks: Buffer[] = [];
    const sink = new Writable({ write(chunk, _encoding, callback) { chunks.push(Buffer.from(chunk)); callback(); } });
    await pipeline(source, meter, sink);
    await writeFile(path, Buffer.concat(chunks));
  }
  const digest = hash.digest("hex");
  if (bytes !== contentLength || digest !== String(item.sha256)) {
    await withAtlas2User(userId, (client) => client.query(
      `UPDATE atlas2_import_items SET upload_status = 'failed', error = $2, updated_at = NOW() WHERE id = $1`,
      [itemId, "업로드된 파일의 크기 또는 해시가 일치하지 않습니다."],
    ).then(() => undefined));
    throw new Error("업로드된 파일을 검증하지 못했습니다.");
  }
  await withAtlas2User(userId, (client) => client.query(
    `UPDATE atlas2_import_items SET upload_status = 'uploaded', object_key = $2, updated_at = NOW() WHERE id = $1`,
    [itemId, key],
  ).then(() => undefined));
}

export async function completeImportBatch(projectId: string, batchId: string, externalUserId: string) {
  const userId = await internalUserId(externalUserId);
  await withAtlas2User(userId, async (client) => {
    const pending = await client.query(`SELECT COUNT(*)::integer AS count FROM atlas2_import_items WHERE batch_id = $1 AND upload_status <> 'uploaded'`, [batchId]);
    if (Number(pending.rows[0].count) > 0) throw new Error("아직 업로드되지 않은 파일이 있습니다.");
    await client.query(`UPDATE atlas2_import_items SET import_status = 'queued', updated_at = NOW() WHERE batch_id = $1 AND import_status = 'pending'`, [batchId]);
    await client.query(`UPDATE atlas2_import_batches SET status = 'queued', updated_at = NOW() WHERE id = $1 AND project_id = $2 AND status = 'receiving'`, [batchId, projectId]);
  });
  return getImportBatch(projectId, batchId, externalUserId);
}

export async function queueBatchAnalysis(projectId: string, batchId: string, externalUserId: string) {
  const userId = await internalUserId(externalUserId);
  await withAtlas2User(userId, async (client) => {
    // Files still being imported are queued too: the worker imports first and then
    // analyzes ("저장 후 설정 찾기" is pressed right after upload, before import).
    const result = await client.query(
      `UPDATE atlas2_import_items SET analysis_status = 'queued', analysis_error = NULL, updated_at = NOW()
       WHERE batch_id = $1 AND project_id = $2 AND import_status IN ('pending', 'queued', 'processing', 'completed')
         AND analysis_status IN ('not_requested', 'failed')`, [batchId, projectId]);
    if (!result.rowCount) {
      const skipped = await client.query(
        `SELECT COUNT(*)::integer AS count FROM atlas2_import_items WHERE batch_id = $1 AND import_status = 'skipped'`, [batchId]);
      throw new Error(Number(skipped.rows[0]?.count) > 0
        ? "이미 저장된 파일이라 건너뛰었습니다. 기존 회차에서 설정 찾기를 실행해 주세요."
        : "분석을 시작할 수 있는 문서가 없습니다.");
    }
    await client.query(`UPDATE atlas2_import_batches SET status = 'processing', updated_at = NOW() WHERE id = $1`, [batchId]);
  });
  return getImportBatch(projectId, batchId, externalUserId);
}

export async function retryBatch(projectId: string, batchId: string, externalUserId: string) {
  const userId = await internalUserId(externalUserId);
  await withAtlas2User(userId, async (client) => {
    await client.query(`UPDATE atlas2_import_items SET import_status = 'queued', error = NULL, lease_until = NULL, leased_by = NULL, updated_at = NOW()
      WHERE batch_id = $1 AND project_id = $2 AND import_status = 'failed' AND retry_count < 3`, [batchId, projectId]);
    await client.query(`UPDATE atlas2_import_items SET analysis_status = 'queued', analysis_error = NULL, lease_until = NULL, leased_by = NULL, updated_at = NOW()
      WHERE batch_id = $1 AND project_id = $2 AND analysis_status = 'failed' AND analysis_retry_count < 3`, [batchId, projectId]);
    await client.query(`UPDATE atlas2_import_batches SET status = 'queued', updated_at = NOW() WHERE id = $1 AND status <> 'canceled'`, [batchId]);
  });
  return getImportBatch(projectId, batchId, externalUserId);
}

export async function cancelBatch(projectId: string, batchId: string, externalUserId: string) {
  const userId = await internalUserId(externalUserId);
  await withAtlas2User(userId, async (client) => {
    await client.query(`UPDATE atlas2_import_items SET import_status = CASE WHEN import_status IN ('pending','queued') THEN 'canceled' ELSE import_status END,
      analysis_status = CASE WHEN analysis_status = 'queued' THEN 'canceled' ELSE analysis_status END, updated_at = NOW()
      WHERE batch_id = $1 AND project_id = $2`, [batchId, projectId]);
    await client.query(`UPDATE atlas2_import_batches SET status = 'canceled', canceled_at = NOW(), updated_at = NOW() WHERE id = $1 AND project_id = $2`, [batchId, projectId]);
  });
  return getImportBatch(projectId, batchId, externalUserId);
}

async function readObject(key: string) {
  const storage = objectStorage();
  if (!storage) return readFile(join(atlas2DataDir(), "imports", key));
  const response = await storage.client.send(new GetObjectCommand({ Bucket: storage.bucket, Key: key }));
  if (!response.Body) throw new Error("원본 파일을 찾을 수 없습니다.");
  return Buffer.from(await response.Body.transformToByteArray());
}

async function refreshProjectIdentity(
  client: import("pg").PoolClient,
  projectId: string,
  filename: string,
  text: string,
  suggestion: { suggestedProjectTitle: string },
) {
  const stem = filename.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
  const genre = inferGenre(`${suggestion.suggestedProjectTitle}\n${text.slice(0, 8000)}`);
  const row = await client.query<{ title: string; project_state: Record<string, unknown> }>(
    `SELECT title, project_state FROM atlas_projects WHERE id = $1 FOR UPDATE`,
    [projectId],
  );
  if (!row.rows[0]) return;
  const currentTitle = String(row.rows[0].title || "");
  const state = { ...(row.rows[0].project_state || {}) };
  const looksLikeFilename = !currentTitle
    || currentTitle === stem
    || currentTitle === filename.replace(/\.[^.]+$/, "")
    || /^\d{6,}/.test(currentTitle);
  const nextTitle = looksLikeFilename && suggestion.suggestedProjectTitle
    ? suggestion.suggestedProjectTitle.slice(0, 120)
    : currentTitle;
  const currentGenre = String(state.genre || "");
  const nextGenre = (!currentGenre || currentGenre === "장르 미분류") && genre !== "장르 미분류"
    ? genre
    : currentGenre;
  if (nextTitle === currentTitle && nextGenre === currentGenre) return;
  await client.query(
    `UPDATE atlas_projects SET title = $2, project_state = $3::jsonb, updated_at = NOW() WHERE id = $1`,
    [projectId, nextTitle, JSON.stringify({ ...state, title: nextTitle, topic: nextTitle, genre: nextGenre })],
  );
}

async function refreshBatch(database: import("pg").Pool, batchId: string) {
  await database.query(
    `UPDATE atlas2_import_batches batch SET
       completed_files = stats.completed,
       failed_files = stats.failed,
       total_characters = stats.characters,
       status = CASE
         WHEN batch.status = 'canceled' THEN 'canceled'
         WHEN stats.active > 0 OR stats.analysis_active > 0 THEN 'processing'
         WHEN stats.failed = batch.total_files THEN 'failed'
         WHEN stats.failed > 0 OR stats.analysis_failed > 0 THEN 'partial'
         ELSE 'ready' END,
       completed_at = CASE WHEN stats.active = 0 AND stats.analysis_active = 0 THEN NOW() ELSE NULL END,
       updated_at = NOW()
     FROM (SELECT COUNT(*) FILTER (WHERE import_status IN ('completed','skipped'))::integer AS completed,
                  COUNT(*) FILTER (WHERE import_status = 'failed')::integer AS failed,
                  COUNT(*) FILTER (WHERE import_status IN ('pending','queued','processing'))::integer AS active,
                  COUNT(*) FILTER (WHERE analysis_status IN ('queued','processing'))::integer AS analysis_active,
                  COUNT(*) FILTER (WHERE analysis_status = 'failed')::integer AS analysis_failed,
                  COALESCE(SUM(character_count), 0)::bigint AS characters
           FROM atlas2_import_items WHERE batch_id = $1) stats
     WHERE batch.id = $1`, [batchId]);
}

async function claimWork(workerId: string) {
  const database = await atlas2Database();
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `SELECT item.*, batch.destination FROM atlas2_import_items item
       JOIN atlas2_import_batches batch ON batch.id = item.batch_id
       WHERE batch.status <> 'canceled' AND (
         item.import_status = 'queued' OR
         (item.import_status = 'processing' AND item.lease_until < NOW()) OR
         (item.import_status = 'completed' AND item.analysis_status = 'queued') OR
         (item.import_status = 'completed' AND item.analysis_status = 'processing' AND item.lease_until < NOW())
       )
       ORDER BY CASE WHEN item.import_status = 'completed' THEN 1 ELSE 0 END, item.created_at, item.item_order
       FOR UPDATE OF item SKIP LOCKED LIMIT 1`,
    );
    const row = result.rows[0];
    if (!row) { await client.query("COMMIT"); return null; }
    const analysis = row.import_status === "completed";
    await client.query(
      `UPDATE atlas2_import_items SET ${analysis ? "analysis_status" : "import_status"} = 'processing',
       lease_until = NOW() + INTERVAL '${IMPORT_LEASE_SECONDS} seconds', leased_by = $2, updated_at = NOW()
       WHERE id = $1`, [row.id, workerId],
    );
    await client.query(`UPDATE atlas2_import_batches SET status = 'processing', updated_at = NOW() WHERE id = $1`, [row.batch_id]);
    await client.query("COMMIT");
    return { ...row, workKind: analysis ? "analysis" as const : "import" as const };
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}

async function importClaimedItem(item: Record<string, unknown>) {
  const database = await atlas2Database();
  // A file counts as a duplicate only while what it created still exists; after the
  // writer deletes those chapters (or sources) the same file can be imported again.
  const duplicate = await database.query(
    `SELECT i.id, i.target_id FROM atlas2_import_items i JOIN atlas2_import_batches b ON b.id = i.batch_id
     WHERE i.project_id = $1 AND i.sha256 = $2 AND i.id <> $3 AND i.import_status = 'completed'
       AND ((b.destination = 'manuscript' AND EXISTS (
              SELECT 1 FROM atlas_manuscript_chapters c
              WHERE c.project_id = i.project_id AND c.deleted_at IS NULL AND c.id = ANY(string_to_array(i.target_id, ','))))
         OR (b.destination = 'sources' AND EXISTS (
              SELECT 1 FROM atlas2_sources s
              WHERE s.project_id = i.project_id AND s.state = 'active' AND s.id = ANY(string_to_array(i.target_id, ',')))))
     LIMIT 1`, [item.project_id, item.sha256, item.id]);
  if (duplicate.rows[0] && !item.force_duplicate) {
    await database.query(`UPDATE atlas2_import_items SET import_status = 'skipped', upload_status = 'skipped',
      analysis_status = CASE WHEN analysis_status = 'queued' THEN 'not_requested' ELSE analysis_status END,
      target_id = $2, error = '동일한 파일이 이미 저장되어 건너뛰었습니다.', lease_until = NULL, leased_by = NULL, updated_at = NOW() WHERE id = $1`,
    [item.id, duplicate.rows[0].target_id]);
    return;
  }
  const buffer = await readObject(String(item.object_key));
  const extracted = extractFile(String(item.filename), buffer);
  if (!extracted.ok) throw new Error(extractFailureMessage(extracted.reason));
  const text = extracted.text.replace(/\r\n/g, "\n");
  if (text.trim().length < 2) throw new Error("파일에 저장할 본문이 없습니다.");
  if (text.length > MAX_MANUSCRIPT_CHARS) throw new Error("파일 하나에서 추출할 수 있는 본문은 50만 자까지입니다.");
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    const reserved = await client.query(`UPDATE atlas2_import_batches
      SET total_characters = total_characters + $2, updated_at = NOW()
      WHERE id = $1 AND total_characters + $2 <= $3 RETURNING total_characters`,
    [item.batch_id, text.length, MAX_IMPORT_CHARACTERS]);
    if (!reserved.rowCount) throw new Error("배치에서 추출할 수 있는 본문은 총 500만 자까지입니다.");
    let targetId: string;
    if (item.destination === "manuscript") {
      // One file is one chapter. The writer-edited title wins; a heading or
      // filename such as "제3화 만남" is used only when no title was given.
      const suggestion = suggestManuscriptTitles(String(item.filename), text, extracted.kind);
      const inferredChapter = suggestion.suggestionSource === "markdown-heading"
        || suggestion.suggestionSource === "chapter-heading"
        || (suggestion.suggestionSource === "filename" && suggestion.suggestedChapterTitle !== "1화");
      const stem = String(item.filename).replace(/\.[^.]+$/, "");
      const untouchedTitles = new Set([stem.trim(), stem.replace(/[_-]+/g, " ").trim()]);
      const writerTitle = String(item.title || "").trim();
      const chapterTitle = (writerTitle && !untouchedTitles.has(writerTitle))
        ? writerTitle
        : inferredChapter ? suggestion.suggestedChapterTitle : (writerTitle || suggestion.suggestedChapterTitle);
      const prior = await client.query(`SELECT COUNT(*)::integer AS value FROM atlas_manuscript_chapters WHERE project_id = $1`, [item.project_id]);
      const order = await client.query(`SELECT COALESCE(MAX(chapter_order), -1) + 1 AS value FROM atlas_manuscript_chapters WHERE project_id = $1`, [item.project_id]);
      const chapterId = newId("chapter");
      await client.query(`INSERT INTO atlas_manuscript_chapters
        (id, project_id, title, chapter_order, content, version, created_at, updated_at)
        VALUES ($1, $2, $3, $4, $5, 1, NOW(), NOW())`,
      [chapterId, item.project_id, chapterTitle.slice(0, 120) || "새 회차", Number(order.rows[0].value), text]);
      const chapterIds = [chapterId];
      targetId = encodeImportTargetIds(chapterIds);
      if (Number(prior.rows[0].value) === 0) {
        await refreshProjectIdentity(client, String(item.project_id), String(item.filename), text, suggestion);
      }
    } else {
      targetId = newId("src");
      const source = attachSourceLifecycle(buildSource({ id: targetId, ordinal: sourceOrdinalFromId(targetId), label: String(item.title),
        kind: extracted.kind as SourceKind, text, createdAt: Date.now() }));
      await client.query(`INSERT INTO atlas2_sources (id, project_id, label, kind, text, created_at, updated_at, lineage_key, state)
        VALUES ($1, $2, $3, $4, $5, NOW(), NOW(), $6, 'active')`, [source.id, item.project_id, source.label, source.kind, source.text, source.lineageKey]);
      for (const span of source.spans) await client.query(`INSERT INTO atlas2_source_spans
        (id, project_id, source_id, span_index, start_offset, end_offset, text, hash)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (project_id, id) DO NOTHING`,
        [span.id, item.project_id, source.id, span.index, span.start, span.end, span.text, span.hash]);
    }
    const now = Date.now();
    await client.query(`UPDATE atlas_projects SET updated_at = NOW(), project_state = jsonb_set(project_state, '{updatedAt}', to_jsonb($2::bigint)) WHERE id = $1`, [item.project_id, now]);
    await client.query(`UPDATE atlas2_import_items SET import_status = 'completed', character_count = $2, target_id = $3,
      error = NULL, lease_until = NULL, leased_by = NULL, updated_at = NOW() WHERE id = $1`, [item.id, text.length, targetId]);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}

async function analyzeClaimedItem(item: Record<string, unknown>) {
  const targetIds = splitImportTargetIds(item.target_id ? String(item.target_id) : "");
  if (item.destination === "manuscript") {
    if (!targetIds.length) throw new Error("가져온 원고 회차를 찾을 수 없습니다.");
    for (const chapterId of targetIds) {
      await persistAnalysisForTarget({ ...item, target_id: chapterId }, { completeItem: false });
    }
    const database = await atlas2Database();
    await database.query(`UPDATE atlas2_import_items SET analysis_status = 'completed', analysis_error = NULL,
      lease_until = NULL, leased_by = NULL, updated_at = NOW() WHERE id = $1`, [item.id]);
    return;
  }
  await persistAnalysisForTarget(item, { completeItem: true });
}

async function persistAnalysisForTarget(item: Record<string, unknown>, options: { completeItem: boolean }) {
  const project = await getProject(String(item.project_id));
  if (!project) throw new Error("작품을 찾을 수 없습니다.");
  let source: Source;
  let revision: ManuscriptRevision | null = null;
  if (item.destination === "manuscript") {
    const chapter = project.manuscripts.find((value) => value.id === item.target_id);
    if (!chapter) throw new Error("가져온 원고 회차를 찾을 수 없습니다.");
    revision = { id: newId("rev"), chapterId: chapter.id, content: chapter.content || "", version: chapter.version,
      reason: "analysis", createdAt: Date.now() };
    const sourceId = newId("src");
    source = attachSourceLifecycle(buildSource({ id: sourceId, ordinal: sourceOrdinalFromId(sourceId),
      label: `${chapter.title} · 분석본 v${chapter.version}`, kind: "manuscript", text: chapter.content || "", createdAt: Date.now() }), {
      lineageKey: `chapter:${chapter.id}`,
      manuscriptChapterId: chapter.id,
      manuscriptRevisionId: revision.id,
      manuscriptVersion: chapter.version,
      state: "active",
    });
  } else {
    const found = project.sources.find((value) => value.id === item.target_id);
    if (!found) throw new Error("가져온 자료를 찾을 수 없습니다.");
    source = found;
  }
  const extraction = await runExtract({ ...project, sources: project.sources.concat(source) }, source);
  const database = await atlas2Database();
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    if (revision) {
      await client.query(`INSERT INTO atlas_manuscript_revisions
        (id, project_id, chapter_id, content, version, reason, created_at)
        VALUES ($1,$2,$3,$4,$5,'analysis',to_timestamp($6 / 1000.0)) ON CONFLICT (id) DO NOTHING`,
      [revision.id, item.project_id, revision.chapterId, revision.content, revision.version, revision.createdAt]);
      await client.query(`UPDATE atlas_manuscript_chapters SET last_analyzed_revision_id = $1
        WHERE id = $2 AND project_id = $3 AND version = $4`, [revision.id, revision.chapterId, item.project_id, revision.version]);
      await client.query(`DELETE FROM atlas_manuscript_revisions WHERE id IN (
        SELECT id FROM atlas_manuscript_revisions WHERE chapter_id = $1 ORDER BY created_at DESC OFFSET 20
      )`, [revision.chapterId]);
      await client.query(
        `UPDATE atlas2_sources SET state = 'superseded', superseded_by_source_id = $1, deactivated_at = NOW()
         WHERE project_id = $2 AND lineage_key = $3 AND state = 'active' AND id <> $1`,
        [source.id, item.project_id, source.lineageKey],
      );
      await client.query(`INSERT INTO atlas2_sources
        (id, project_id, label, kind, text, manuscript_chapter_id, manuscript_revision_id, created_at, updated_at,
         lineage_key, state, manuscript_version)
        VALUES ($1,$2,$3,$4,$5,$6,$7,to_timestamp($8 / 1000.0),NOW(),$9,'active',$10)`,
      [source.id, item.project_id, source.label, source.kind, source.text, source.manuscriptChapterId, source.manuscriptRevisionId, source.createdAt, source.lineageKey, source.manuscriptVersion ?? null]);
      for (const span of source.spans) await client.query(`INSERT INTO atlas2_source_spans
        (id, project_id, source_id, span_index, start_offset, end_offset, text, hash)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (project_id,id) DO NOTHING`,
        [span.id, item.project_id, source.id, span.index, span.start, span.end, span.text, span.hash]);
      await client.query(`UPDATE atlas2_canon_candidates candidate SET status = 'superseded', updated_at = NOW()
        WHERE candidate.project_id = $1 AND candidate.status = 'pending' AND EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(candidate.evidence) evidence(id)
          JOIN atlas2_source_spans span ON span.project_id = candidate.project_id AND span.id = evidence.id
          JOIN atlas2_sources old_source ON old_source.id = span.source_id
          WHERE old_source.manuscript_chapter_id = $2 AND old_source.id <> $3
        )`, [item.project_id, revision.chapterId, source.id]);
      await client.query(`UPDATE atlas2_canon_candidates candidate
        SET status = 'needs_revalidation', revalidation_reason = 'source-superseded', updated_at = NOW()
        WHERE candidate.project_id = $1 AND candidate.status = 'approved' AND EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(COALESCE(candidate.evidence_source_ids, '[]'::jsonb)) source_id(id)
          JOIN atlas2_sources old_source ON old_source.id = source_id.id
          WHERE old_source.manuscript_chapter_id = $2 AND old_source.id <> $3
        )`, [item.project_id, revision.chapterId, source.id]);
      await client.query(`UPDATE atlas_manuscript_chapters
        SET active_analysis_source_id = $1, analyzed_version = version
        WHERE id = $2 AND project_id = $3`, [source.id, revision.chapterId, item.project_id]);
    } else {
      await client.query(`UPDATE atlas2_canon_candidates candidate SET status = 'superseded', updated_at = NOW()
        WHERE candidate.project_id = $1 AND candidate.status = 'pending' AND EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(candidate.evidence) evidence(id)
          JOIN atlas2_source_spans span ON span.project_id = candidate.project_id AND span.id = evidence.id
          WHERE span.source_id = $2
        )`, [item.project_id, source.id]);
    }
    for (const candidate of extraction.candidates) await client.query(`INSERT INTO atlas2_canon_candidates
      (id, project_id, kind, title, statement, detail, tags, confidence, confidence_source, evidence, status, origin, created_at, updated_at, evidence_source_ids)
      VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10::jsonb,$11,$12,to_timestamp($13 / 1000.0),to_timestamp($14 / 1000.0),$15::jsonb)
      ON CONFLICT (id) DO NOTHING`, [candidate.id, item.project_id, candidate.kind, candidate.title, candidate.statement,
      candidate.detail || null, JSON.stringify(candidate.tags), candidate.confidence, candidate.confidenceSource,
      JSON.stringify(candidate.evidence), candidate.status, candidate.origin, candidate.createdAt, candidate.updatedAt,
      JSON.stringify(candidate.evidenceSourceIds || [source.id])]);
    const now = Date.now();
    await client.query(`UPDATE atlas_projects SET updated_at = NOW(),
      project_state = jsonb_set(project_state - '_normalizedSignature', '{updatedAt}', to_jsonb($2::bigint)) WHERE id = $1`, [item.project_id, now]);
    if (options.completeItem) {
      await client.query(`UPDATE atlas2_import_items SET analysis_status = 'completed', analysis_error = NULL,
        lease_until = NULL, leased_by = NULL, updated_at = NOW() WHERE id = $1`, [item.id]);
    }
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}

export async function processOneImportWork(workerId = `worker-${process.pid}`) {
  const item = await claimWork(workerId);
  if (!item) return { processed: false as const };
  const database = await atlas2Database();
  const heartbeat = setInterval(() => {
    void database.query(`UPDATE atlas2_import_items SET lease_until = NOW() + INTERVAL '${IMPORT_LEASE_SECONDS} seconds'
      WHERE id = $1 AND leased_by = $2 AND (import_status = 'processing' OR analysis_status = 'processing')`, [item.id, workerId]);
  }, 60_000);
  heartbeat.unref?.();
  try {
    if (item.workKind === "import") await importClaimedItem(item);
    else await analyzeClaimedItem(item);
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 500) : "처리에 실패했습니다.";
    if (item.workKind === "import") await database.query(`UPDATE atlas2_import_items SET import_status = CASE WHEN retry_count + 1 < 3 THEN 'queued' ELSE 'failed' END,
      analysis_status = CASE WHEN retry_count + 1 >= 3 AND analysis_status = 'queued' THEN 'not_requested' ELSE analysis_status END, retry_count = retry_count + 1,
      error = $2, lease_until = NULL, leased_by = NULL, updated_at = NOW() WHERE id = $1`, [item.id, message]);
    else await database.query(`UPDATE atlas2_import_items SET analysis_status = CASE WHEN analysis_retry_count + 1 < 3 THEN 'queued' ELSE 'failed' END, analysis_retry_count = analysis_retry_count + 1,
      analysis_error = $2, lease_until = NULL, leased_by = NULL, updated_at = NOW() WHERE id = $1`, [item.id, message]);
  } finally { clearInterval(heartbeat); }
  await refreshBatch(database, String(item.batch_id));
  return { processed: true as const, itemId: String(item.id), workKind: item.workKind };
}
