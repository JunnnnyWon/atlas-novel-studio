import type { PersistentUploadIngestionJob } from "./atlas-ocr-worker";

export type { PersistentUploadIngestionJob } from "./atlas-ocr-worker";

export type UploadIngestionOpsOptions = {
  maxConcurrency?: number;
  staleRunningMs?: number;
  targetDrainCycles?: number;
  now?: () => Date;
};

export type UploadIngestionOpsAlert = {
  id: "dead-ocr-jobs" | "stale-running-ocr-jobs";
  severity: "warning" | "critical";
  message: string;
  jobIds: string[];
};

const DEFAULT_OCR_WORKER_CONCURRENCY = 1;
const DEFAULT_STALE_RUNNING_MS = 15 * 60 * 1000;
const DEFAULT_TARGET_DRAIN_CYCLES = 5;

function positiveInteger(value: unknown, fallback: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function isRunnable(job: PersistentUploadIngestionJob) {
  return (job.status === "queued" || job.status === "failed") && job.attempt < job.retryPolicy.maxAttempts;
}

function startedAtAgeMs(job: PersistentUploadIngestionJob, now: Date) {
  if (!job.startedAt) return 0;
  const startedAt = new Date(job.startedAt);
  if (Number.isNaN(startedAt.getTime())) return 0;
  return Math.max(0, now.getTime() - startedAt.getTime());
}

export function summarizeUploadIngestionOps(
  jobs: PersistentUploadIngestionJob[],
  options: UploadIngestionOpsOptions = {}
) {
  const now = options.now?.() ?? new Date();
  const maxConcurrency = positiveInteger(
    options.maxConcurrency ?? process.env.ATLAS_OCR_WORKER_CONCURRENCY,
    DEFAULT_OCR_WORKER_CONCURRENCY
  );
  const staleRunningMs = positiveInteger(
    options.staleRunningMs ?? process.env.ATLAS_OCR_STALE_RUNNING_MS,
    DEFAULT_STALE_RUNNING_MS
  );
  const targetDrainCycles = positiveInteger(
    options.targetDrainCycles ?? process.env.ATLAS_OCR_TARGET_DRAIN_CYCLES,
    DEFAULT_TARGET_DRAIN_CYCLES
  );
  const counts = {
    queued: jobs.filter((job) => job.status === "queued").length,
    running: jobs.filter((job) => job.status === "running").length,
    failed: jobs.filter((job) => job.status === "failed").length,
    succeeded: jobs.filter((job) => job.status === "succeeded").length,
    dead: jobs.filter((job) => job.status === "dead").length
  };
  const runnable = jobs.filter(isRunnable).length;
  const availableSlots = Math.max(0, maxConcurrency - counts.running);
  const estimatedDrainCycles = runnable > 0 ? Math.ceil(runnable / Math.max(1, maxConcurrency)) : 0;
  const recommendedConcurrency = runnable > 0
    ? Math.max(1, Math.ceil(runnable / targetDrainCycles))
    : 1;
  const recommendation = recommendedConcurrency > maxConcurrency
    ? "increase-concurrency"
    : estimatedDrainCycles <= targetDrainCycles
      ? "within-target"
      : "monitor";
  const deadJobIds = jobs.filter((job) => job.status === "dead").map((job) => job.id);
  const staleRunningJobIds = jobs
    .filter((job) => job.status === "running" && startedAtAgeMs(job, now) >= staleRunningMs)
    .map((job) => job.id);
  const alerts: UploadIngestionOpsAlert[] = [];
  if (deadJobIds.length > 0) {
    alerts.push({
      id: "dead-ocr-jobs",
      severity: "critical",
      message: "OCR jobs reached dead state and need operator review.",
      jobIds: deadJobIds
    });
  }
  if (staleRunningJobIds.length > 0) {
    alerts.push({
      id: "stale-running-ocr-jobs",
      severity: "warning",
      message: "OCR jobs have been running longer than the configured stale threshold.",
      jobIds: staleRunningJobIds
    });
  }

  return {
    scheduler: {
      mode: "polling",
      maxConcurrency,
      running: counts.running,
      runnable,
      availableSlots,
      shouldRun: runnable > 0 && availableSlots > 0,
      workerEndpoint: "/api/ingestion/worker",
      monitorEndpoint: "/api/ingestion/jobs"
    },
    counts,
    throughput: {
      runnableBacklog: runnable,
      targetDrainCycles,
      estimatedDrainCycles,
      recommendedConcurrency,
      recommendation
    },
    alerting: {
      status: alerts.length > 0 ? "attention" : "ok",
      alerts
    }
  };
}

export function redactUploadIngestionJob(job: PersistentUploadIngestionJob) {
  return {
    id: job.id,
    fileName: job.fileName,
    kind: job.kind,
    status: job.status,
    reason: job.reason,
    attempt: job.attempt,
    retryPolicy: job.retryPolicy,
    chunking: job.chunking,
    contentType: job.contentType,
    label: job.label,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    lastError: job.lastError,
    result: job.result
  };
}

export function durableUploadIngestionJobResponse(job: PersistentUploadIngestionJob) {
  return {
    ...redactUploadIngestionJob(job),
    durable: true,
    monitor: "/api/ingestion/jobs",
    worker: "/api/ingestion/worker"
  };
}
