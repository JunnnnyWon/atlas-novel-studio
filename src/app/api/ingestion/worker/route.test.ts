import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { enqueueUploadIngestionJob } from "@/lib/atlas-ocr-worker";
import { POST } from "./route";

const originalWorkspaceRoot = process.env.ATLAS_WORKSPACE_ROOT;
const originalOcrConcurrency = process.env.ATLAS_OCR_WORKER_CONCURRENCY;
const tempRoots: string[] = [];

function restoreEnv(key: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}

async function tempRoot() {
  const root = await mkdtemp(join(tmpdir(), "atlas-ingestion-worker-route-"));
  tempRoots.push(root);
  return root;
}

afterEach(() => {
  restoreEnv("ATLAS_WORKSPACE_ROOT", originalWorkspaceRoot);
  restoreEnv("ATLAS_OCR_WORKER_CONCURRENCY", originalOcrConcurrency);
});

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("ingestion worker API route", () => {
  it("returns idle when no OCR job is queued", async () => {
    process.env.ATLAS_WORKSPACE_ROOT = await tempRoot();

    const response = await POST(
      new Request("http://atlas.test/api/ingestion/worker", {
        method: "POST",
        headers: {
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        }
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      status: "idle",
      workspace: {
        tenantId: "writer-a",
        workspaceId: "novel-1"
      }
    });
  });

  it("does not start another OCR job when concurrency slots are full", async () => {
    const root = await tempRoot();
    process.env.ATLAS_WORKSPACE_ROOT = root;
    process.env.ATLAS_OCR_WORKER_CONCURRENCY = "1";
    const ingestionPath = join(root, "tenants", "writer-a", "ingestion", "novel-1.json");
    const workspacePath = join(root, "tenants", "writer-a", "workspaces", "novel-1.json");
    const baseJob = {
      fileName: "scan.pdf",
      kind: "pdf-ocr" as const,
      status: "queued" as const,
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

    await enqueueUploadIngestionJob({
      ingestionPath,
      workspacePath,
      scope: { tenantId: "writer-a", workspaceId: "novel-1" },
      job: {
        ...baseJob,
        id: "running-scan"
      },
      label: "실행 중 원고",
      contentType: "application/pdf",
      bytes: Buffer.from("running")
    });
    await enqueueUploadIngestionJob({
      ingestionPath,
      workspacePath,
      scope: { tenantId: "writer-a", workspaceId: "novel-1" },
      job: {
        ...baseJob,
        id: "queued-scan"
      },
      label: "대기 원고",
      contentType: "application/pdf",
      bytes: Buffer.from("queued")
    });
    const jobs = JSON.parse(await readFile(ingestionPath, "utf8"));
    jobs[0] = {
      ...jobs[0],
      status: "running",
      startedAt: "2026-07-06T00:00:00.000Z"
    };
    await writeFile(ingestionPath, `${JSON.stringify(jobs, null, 2)}\n`, "utf8");

    const response = await POST(
      new Request("http://atlas.test/api/ingestion/worker", {
        method: "POST",
        headers: {
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        }
      })
    );
    const payload = await response.json();
    const stored = JSON.parse(await readFile(ingestionPath, "utf8"));

    expect(response.status).toBe(202);
    expect(payload).toMatchObject({
      status: "busy",
      ops: {
        scheduler: {
          running: 1,
          availableSlots: 0,
          shouldRun: false
        }
      }
    });
    expect(stored.find((job: { id: string }) => job.id === "queued-scan")).toMatchObject({
      status: "queued",
      attempt: 0
    });
  });
});
