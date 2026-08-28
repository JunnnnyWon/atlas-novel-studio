import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runReview } from "./ai";
import { dedupeReviewIssues, mergeReviewedCoverage, splitReviewChunks } from "./review-chunks";
import { freshApprovedCanon } from "./source-lifecycle";
import { atlas2DataDir, hasAtlas2Postgres, newId } from "./store";
import { throughOrderForReview } from "./temporal-canon";
import type { DraftReview, ReviewCoverage, ReviewJob, ReviewJobStatus } from "./types";

function jobsDir(projectId: string) {
  return join(atlas2DataDir(), "review-jobs", projectId);
}

function jobPath(projectId: string, jobId: string) {
  return join(jobsDir(projectId), `${jobId}.json`);
}

const inFlight = new Set<string>();

async function db() {
  const { Pool } = await import("pg");
  return new Pool({ connectionString: process.env.DATABASE_URL });
}

async function persistJob(job: ReviewJob) {
  if (hasAtlas2Postgres()) {
    const pool = await db();
    try {
      await pool.query(
        `INSERT INTO atlas2_review_jobs
         (id, project_id, chapter_id, scope, status, progress, coverage, review, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb, to_timestamp($9 / 1000.0), to_timestamp($10 / 1000.0))
         ON CONFLICT (id) DO UPDATE SET
           status = EXCLUDED.status, progress = EXCLUDED.progress, coverage = EXCLUDED.coverage,
           review = EXCLUDED.review, updated_at = EXCLUDED.updated_at`,
        [
          job.id, job.projectId, job.chapterId || null, job.scope, job.status, job.progress,
          JSON.stringify(job.coverage), job.review ? JSON.stringify(job.review) : null,
          job.createdAt, job.updatedAt,
        ],
      );
    } finally {
      await pool.end();
    }
    return;
  }
  await mkdir(jobsDir(job.projectId), { recursive: true });
  await writeFile(jobPath(job.projectId, job.id), JSON.stringify(job), "utf8");
}

export async function getReviewJob(projectId: string, jobId: string): Promise<ReviewJob | null> {
  if (hasAtlas2Postgres()) {
    const pool = await db();
    try {
      const result = await pool.query(
        `SELECT id, project_id, chapter_id, scope, status, progress, coverage, review,
                (extract(epoch FROM created_at) * 1000)::bigint AS created_at,
                (extract(epoch FROM updated_at) * 1000)::bigint AS updated_at
         FROM atlas2_review_jobs WHERE project_id = $1 AND id = $2 LIMIT 1`,
        [projectId, jobId],
      );
      const row = result.rows[0];
      if (!row) return null;
      return {
        id: String(row.id),
        projectId: String(row.project_id),
        chapterId: row.chapter_id ? String(row.chapter_id) : undefined,
        scope: row.scope,
        status: row.status,
        progress: Number(row.progress),
        coverage: row.coverage,
        review: row.review || undefined,
        createdAt: Number(row.created_at),
        updatedAt: Number(row.updated_at),
      };
    } finally {
      await pool.end();
    }
  }
  try {
    return JSON.parse(await readFile(jobPath(projectId, jobId), "utf8")) as ReviewJob;
  } catch {
    return null;
  }
}

export async function createReviewJob(input: {
  projectId: string;
  chapterId?: string;
  scope: ReviewJob["scope"];
  draftLabel: string;
  draft: string;
  chapterVersion: number;
  canonSnapshotIds: string[];
}): Promise<ReviewJob> {
  const chunks = splitReviewChunks(input.draft);
  const coverage: ReviewCoverage = {
    totalCharacters: input.draft.length,
    reviewedCharacters: 0,
    chunksTotal: chunks.length,
    chunksCompleted: 0,
    failedRanges: [],
    sourceChapterVersion: input.chapterVersion,
    canonSnapshotIds: input.canonSnapshotIds,
  };
  const job: ReviewJob = {
    id: newId("rjob"),
    projectId: input.projectId,
    chapterId: input.chapterId,
    scope: input.scope,
    status: "queued",
    progress: 0,
    coverage,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  await persistJob(job);
  return job;
}

export async function processReviewJob(input: {
  job: ReviewJob;
  project: Parameters<typeof runReview>[0];
  draftLabel: string;
  draft: string;
}): Promise<ReviewJob> {
  if (inFlight.has(input.job.id)) return input.job;
  inFlight.add(input.job.id);
  try {
    const job = { ...input.job, status: "running" as ReviewJobStatus, updatedAt: Date.now() };
    await persistJob(job);
    const chunks = splitReviewChunks(input.draft);
    const chunkResults: Array<{ start: number; end: number; ok: boolean }> = [];
    const issues: DraftReview["issues"] = [];
    let fallback = false;
    let provider: DraftReview["provider"] = "local";
    for (let index = 0; index < chunks.length; index += 1) {
      const chunk = chunks[index];
      let ok = false;
      for (let attempt = 0; attempt < 2 && !ok; attempt += 1) {
        try {
          const through = throughOrderForReview(input.project, input.job.chapterId, input.draftLabel);
          const run = await runReview(input.project, `${input.draftLabel} · ${index + 1}/${chunks.length}`, chunk.text, through);
          provider = run.provider;
          fallback = fallback || run.fallback;
          for (const issue of run.issues) {
            const excerpt = issue.excerpt || "";
            const found = excerpt ? chunk.text.indexOf(excerpt.slice(0, 40)) : -1;
            issues.push({
              ...issue,
              start: found >= 0 ? chunk.start + found : chunk.start,
              end: found >= 0 ? chunk.start + found + excerpt.length : chunk.end,
            });
          }
          ok = true;
        } catch {
          ok = false;
        }
      }
      chunkResults.push({ start: chunk.start, end: chunk.end, ok });
      job.coverage.chunksCompleted = chunkResults.filter((item) => item.ok).length;
      job.progress = Math.round((chunkResults.length / chunks.length) * 100);
      job.updatedAt = Date.now();
      await persistJob(job);
    }
    const merged = mergeReviewedCoverage(chunkResults, input.draft.length);
    job.coverage.reviewedCharacters = merged.reviewedCharacters;
    job.coverage.failedRanges = merged.failedRanges;
    const review: DraftReview = {
      id: newId("rev"),
      createdAt: Date.now(),
      projectId: input.job.projectId,
      chapterId: input.job.chapterId,
      draftLabel: input.draftLabel,
      scope: input.job.scope,
      coverage: job.coverage,
      issues: dedupeReviewIssues(issues),
      summary: merged.failedRanges.length
        ? `점검 ${merged.reviewedCharacters.toLocaleString("ko-KR")} / ${input.draft.length.toLocaleString("ko-KR")}자`
        : `${dedupeReviewIssues(issues).length}건의 검수 항목을 찾았습니다.`,
      provider,
      fallback,
    };
    job.review = review;
    if (merged.reviewedCharacters === input.draft.length && merged.failedRanges.length === 0) {
      job.status = "completed";
    } else if (merged.reviewedCharacters === 0) {
      job.status = "failed";
    } else {
      job.status = "partial";
    }
    job.progress = 100;
    job.updatedAt = Date.now();
    await persistJob(job);
    return job;
  } finally {
    inFlight.delete(input.job.id);
  }
}

export function revalidationExcludedCount(project: { candidates: Array<{ status: string }> }) {
  return project.candidates.filter((candidate) => candidate.status === "needs_revalidation").length;
}

export function approvedCanonCount(project: Parameters<typeof freshApprovedCanon>[0], throughChapterOrder?: number) {
  return freshApprovedCanon(project, throughChapterOrder).length;
}
