import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { enqueueUploadIngestionJob } from "@/lib/atlas-ocr-worker";
import { GET } from "./route";

const originalWorkspaceRoot = process.env.ATLAS_WORKSPACE_ROOT;
const tempRoots: string[] = [];

function restoreEnv(key: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}

async function tempRoot() {
  const root = await mkdtemp(join(tmpdir(), "atlas-ingestion-route-"));
  tempRoots.push(root);
  return root;
}

afterEach(() => {
  restoreEnv("ATLAS_WORKSPACE_ROOT", originalWorkspaceRoot);
});

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("ingestion jobs API route", () => {
  it("returns redacted durable OCR job status for the selected workspace", async () => {
    const root = await tempRoot();
    process.env.ATLAS_WORKSPACE_ROOT = root;
    await enqueueUploadIngestionJob({
      ingestionPath: join(root, "tenants", "writer-a", "ingestion", "novel-1.json"),
      workspacePath: join(root, "tenants", "writer-a", "workspaces", "novel-1.json"),
      scope: { tenantId: "writer-a", workspaceId: "novel-1" },
      job: {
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
      },
      label: "스캔 원고",
      contentType: "application/pdf",
      bytes: Buffer.from("raw-pdf-binary")
    });

    const response = await GET(
      new Request("http://atlas.test/api/ingestion/jobs", {
        headers: {
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        }
      })
    );
    const payload = await response.json();
    const serialized = JSON.stringify(payload);

    expect(response.status).toBe(200);
    expect(payload.jobs[0]).toMatchObject({
      id: "ingest-scan",
      fileName: "scan.pdf",
      kind: "pdf-ocr",
      status: "queued",
      attempt: 0,
      retryPolicy: {
        maxAttempts: 3,
        attempt: 0
      }
    });
    expect(payload.ops).toMatchObject({
      scheduler: {
        maxConcurrency: 1,
        runnable: 1,
        availableSlots: 1,
        shouldRun: true,
        workerEndpoint: "/api/ingestion/worker"
      },
      alerting: {
        status: "ok"
      }
    });
    expect(serialized).not.toContain("rawAssetPath");
    expect(serialized).not.toContain("raw-pdf-binary");
  });
});
