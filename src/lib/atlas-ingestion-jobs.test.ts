import { describe, expect, it } from "vitest";
import {
  summarizeUploadIngestionOps,
  type PersistentUploadIngestionJob
} from "./atlas-ingestion-jobs";

function job(overrides: Partial<PersistentUploadIngestionJob>): PersistentUploadIngestionJob {
  return {
    id: "job-1",
    fileName: "scan.pdf",
    kind: "pdf-ocr",
    status: "queued",
    reason: "scanned_pdf_requires_ocr",
    retryPolicy: {
      maxAttempts: 3,
      attempt: 0
    },
    chunking: {
      maxBytes: 1_000_000,
      receivedBytes: 32
    },
    tenantId: "writer-a",
    workspaceId: "novel-1",
    workspacePath: "/tmp/workspace.json",
    rawAssetPath: "/tmp/raw.bin",
    rawSha256: "hash",
    contentType: "application/pdf",
    attempt: 0,
    createdAt: "2026-07-06T00:00:00.000Z",
    updatedAt: "2026-07-06T00:00:00.000Z",
    ...overrides
  };
}

describe("atlas ingestion job operations", () => {
  it("summarizes scheduler capacity without exposing raw asset paths", () => {
    const ops = summarizeUploadIngestionOps([
      job({ id: "queued-1", status: "queued" }),
      job({
        id: "failed-1",
        status: "failed",
        attempt: 1,
        retryPolicy: { maxAttempts: 3, attempt: 1 }
      }),
      job({
        id: "running-1",
        status: "running",
        startedAt: "2026-07-06T00:04:00.000Z"
      })
    ], {
      maxConcurrency: 2,
      now: () => new Date("2026-07-06T00:05:00.000Z")
    });

    expect(ops).toMatchObject({
      scheduler: {
        mode: "polling",
        maxConcurrency: 2,
        running: 1,
        runnable: 2,
        availableSlots: 1,
        shouldRun: true,
        workerEndpoint: "/api/ingestion/worker",
        monitorEndpoint: "/api/ingestion/jobs"
      },
      counts: {
        queued: 1,
        failed: 1,
        running: 1
      },
      alerting: {
        status: "ok",
        alerts: []
      }
    });
    expect(JSON.stringify(ops)).not.toContain("rawAssetPath");
    expect(JSON.stringify(ops)).not.toContain("/tmp/raw.bin");
  });

  it("raises alerts for dead and stale running OCR jobs", () => {
    const ops = summarizeUploadIngestionOps([
      job({
        id: "running-old",
        status: "running",
        startedAt: "2026-07-06T00:00:00.000Z"
      }),
      job({
        id: "dead-1",
        status: "dead",
        attempt: 3,
        retryPolicy: { maxAttempts: 3, attempt: 3 },
        lastError: "tesseract failed"
      })
    ], {
      maxConcurrency: 1,
      staleRunningMs: 5 * 60 * 1000,
      now: () => new Date("2026-07-06T00:20:00.000Z")
    });

    expect(ops.scheduler.shouldRun).toBe(false);
    expect(ops.scheduler.availableSlots).toBe(0);
    expect(ops.alerting.status).toBe("attention");
    expect(ops.alerting.alerts.map((alert) => alert.id)).toEqual([
      "dead-ocr-jobs",
      "stale-running-ocr-jobs"
    ]);
    expect(ops.alerting.alerts[0]).toMatchObject({
      severity: "critical",
      jobIds: ["dead-1"]
    });
    expect(ops.alerting.alerts[1]).toMatchObject({
      severity: "warning",
      jobIds: ["running-old"]
    });
  });

  it("recommends OCR worker concurrency from runnable backlog and target drain cycles", () => {
    const ops = summarizeUploadIngestionOps([
      job({ id: "queued-1", status: "queued" }),
      job({ id: "queued-2", status: "queued" }),
      job({ id: "queued-3", status: "queued" }),
      job({ id: "queued-4", status: "queued" }),
      job({ id: "queued-5", status: "queued" }),
      job({ id: "failed-1", status: "failed", attempt: 1, retryPolicy: { maxAttempts: 3, attempt: 1 } })
    ], {
      maxConcurrency: 1,
      targetDrainCycles: 3
    });

    expect(ops.throughput).toEqual({
      runnableBacklog: 6,
      targetDrainCycles: 3,
      estimatedDrainCycles: 6,
      recommendedConcurrency: 2,
      recommendation: "increase-concurrency"
    });
  });
});
