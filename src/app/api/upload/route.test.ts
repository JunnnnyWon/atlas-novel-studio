import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readUploadIngestionJobs } from "@/lib/atlas-ocr-worker";
import { POST } from "./route";

const originalMaxSourceTextBytes = process.env.ATLAS_MAX_SOURCE_TEXT_BYTES;
const originalWorkspaceRoot = process.env.ATLAS_WORKSPACE_ROOT;
const tempRoots: string[] = [];

function restoreEnv(key: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}

afterEach(() => {
  restoreEnv("ATLAS_MAX_SOURCE_TEXT_BYTES", originalMaxSourceTextBytes);
  restoreEnv("ATLAS_WORKSPACE_ROOT", originalWorkspaceRoot);
});

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function tempRoot() {
  const root = await mkdtemp(join(tmpdir(), "atlas-upload-route-"));
  tempRoots.push(root);
  return root;
}

describe("upload API route", () => {
  it("imports uploaded text files into canon candidates", async () => {
    const formData = new FormData();
    formData.set(
      "file",
      new File(["검은 반지는 재단 기록실 출입 권한이다."], "clue.txt", {
        type: "text/plain"
      })
    );

    const response = await POST(
      new Request("http://atlas.test/api/upload", {
        method: "POST",
        body: formData
      })
    );

    expect(response.status).toBe(200);
    const analysis = await response.json();
    expect(analysis.source.label).toBe("clue.txt");
    expect(analysis.candidates[0].subject).toBe("검은 반지");
  });

  it("rejects uploaded text over the configured byte limit", async () => {
    process.env.ATLAS_MAX_SOURCE_TEXT_BYTES = "8";
    const formData = new FormData();
    formData.set(
      "file",
      new File(["가나다"], "too-large.txt", {
        type: "text/plain"
      })
    );

    const response = await POST(
      new Request("http://atlas.test/api/upload", {
        method: "POST",
        body: formData
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "Uploaded text exceeds max source size"
    });
  });

  it("queues scanned PDF uploads for background OCR ingestion", async () => {
    const scannedPdf = new File(
      ["%PDF-1.4\n1 0 obj\n<< /Subtype /Image >>\nstream\nbinary-image\nendstream\nendobj\n%%EOF"],
      "scan.pdf",
      { type: "application/pdf" }
    );
    const formData = new FormData();
    formData.set("file", scannedPdf);

    const response = await POST(
      new Request("http://atlas.test/api/upload", {
        method: "POST",
        body: formData
      })
    );

    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toMatchObject({
      status: "queued",
      job: {
        fileName: "scan.pdf",
        kind: "pdf-ocr",
        reason: "scanned_pdf_requires_ocr",
        retryPolicy: {
          maxAttempts: 3
        }
      }
    });
  });

  it("persists OCR jobs when a scanned upload is submitted with persist=true", async () => {
    const root = await tempRoot();
    process.env.ATLAS_WORKSPACE_ROOT = root;
    const scannedPdf = new File(
      ["%PDF-1.4\n1 0 obj\n<< /Subtype /Image >>\nstream\nbinary-image\nendstream\nendobj\n%%EOF"],
      "scan.pdf",
      { type: "application/pdf" }
    );
    const formData = new FormData();
    formData.set("file", scannedPdf);
    formData.set("label", "스캔 원고");
    formData.set("persist", "true");

    const response = await POST(
      new Request("http://atlas.test/api/upload", {
        method: "POST",
        headers: {
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: formData
      })
    );

    expect(response.status).toBe(202);
    const payload = await response.json();
    expect(payload).toMatchObject({
      status: "queued",
      job: {
        fileName: "scan.pdf",
        durable: true,
        status: "queued",
        attempt: 0,
        monitor: "/api/ingestion/jobs"
      }
    });
    expect(JSON.stringify(payload)).not.toContain("rawAssetPath");

    const jobs = await readUploadIngestionJobs(join(root, "tenants", "writer-a", "ingestion", "novel-1.json"));
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      label: "스캔 원고",
      tenantId: "writer-a",
      workspaceId: "novel-1",
      status: "queued"
    });
  });
});
