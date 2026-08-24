import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readWorkspacePatch } from "./atlas-store";
import {
  enqueueUploadIngestionJob,
  readUploadIngestionJobs,
  runNextUploadIngestionJob,
  type OcrEngine
} from "./atlas-ocr-worker";
import type { UploadIngestionJob } from "./atlas-upload";

const tempRoots: string[] = [];

async function tempRoot() {
  const root = await mkdtemp(join(tmpdir(), "atlas-ocr-worker-"));
  tempRoots.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function pdfJob(): UploadIngestionJob {
  return {
    id: "ingest-scan",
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
      receivedBytes: 16
    }
  };
}

describe("atlas OCR worker", () => {
  it("persists queued OCR jobs with binary upload bytes outside the monitor JSON", async () => {
    const root = await tempRoot();
    const ingestionPath = join(root, "tenants", "writer-a", "ingestion", "novel.json");
    const bytes = Buffer.from("%PDF image bytes", "utf8");

    const queued = await enqueueUploadIngestionJob({
      ingestionPath,
      workspacePath: join(root, "tenants", "writer-a", "workspaces", "novel.json"),
      scope: { tenantId: "writer-a", workspaceId: "novel" },
      job: pdfJob(),
      label: "스캔 원고",
      contentType: "application/pdf",
      bytes
    });

    const stored = await readUploadIngestionJobs(ingestionPath);
    const monitorJson = await readFile(ingestionPath, "utf8");

    expect(queued).toMatchObject({
      id: "ingest-scan",
      status: "queued",
      attempt: 0,
      contentType: "application/pdf",
      label: "스캔 원고"
    });
    expect(stored).toHaveLength(1);
    expect(stored[0]?.rawAssetPath).toContain("ingest-scan.bin");
    expect(monitorJson).not.toContain("%PDF image bytes");
  });

  it("runs the next queued OCR job, persists extracted text as a source, and records candidate count", async () => {
    const root = await tempRoot();
    const ingestionPath = join(root, "tenants", "writer-a", "ingestion", "novel.json");
    const workspacePath = join(root, "tenants", "writer-a", "workspaces", "novel.json");
    const ocr: OcrEngine = {
      extractText: async () => "검은 반지는 재단 기록실 출입 권한이다."
    };

    await enqueueUploadIngestionJob({
      ingestionPath,
      workspacePath,
      scope: { tenantId: "writer-a", workspaceId: "novel" },
      job: pdfJob(),
      label: "스캔 원고",
      contentType: "application/pdf",
      bytes: Buffer.from("binary")
    });

    const result = await runNextUploadIngestionJob({
      ingestionPath,
      workspacePath,
      scope: { tenantId: "writer-a", workspaceId: "novel" },
      ocr
    });
    const jobs = await readUploadIngestionJobs(ingestionPath);
    const patch = await readWorkspacePatch(workspacePath);

    expect(result?.status).toBe("succeeded");
    expect(jobs[0]).toMatchObject({
      status: "succeeded",
      attempt: 1,
      result: {
        candidateCount: 1,
        spanCount: 1
      }
    });
    expect(patch.sources[0]?.label).toBe("스캔 원고");
    expect(patch.sources[0]?.text).toContain("검은 반지는 재단 기록실 출입 권한");
  });

  it("retries failed OCR jobs until the retry policy is exhausted", async () => {
    const root = await tempRoot();
    const ingestionPath = join(root, "tenants", "writer-a", "ingestion", "novel.json");
    const workspacePath = join(root, "tenants", "writer-a", "workspaces", "novel.json");
    const ocr: OcrEngine = {
      extractText: async () => {
        throw new Error("tesseract failed");
      }
    };

    await enqueueUploadIngestionJob({
      ingestionPath,
      workspacePath,
      scope: { tenantId: "writer-a", workspaceId: "novel" },
      job: {
        ...pdfJob(),
        retryPolicy: { maxAttempts: 2, attempt: 0 }
      },
      label: "스캔 원고",
      contentType: "application/pdf",
      bytes: Buffer.from("binary")
    });

    await runNextUploadIngestionJob({ ingestionPath, workspacePath, scope: { tenantId: "writer-a", workspaceId: "novel" }, ocr });
    await runNextUploadIngestionJob({ ingestionPath, workspacePath, scope: { tenantId: "writer-a", workspaceId: "novel" }, ocr });
    const jobs = await readUploadIngestionJobs(ingestionPath);

    expect(jobs[0]).toMatchObject({
      status: "dead",
      attempt: 2,
      lastError: "tesseract failed"
    });
  });
});
