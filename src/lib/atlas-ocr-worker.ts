import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { promisify } from "node:util";
import { importSourceText, type ImportAnalysis } from "./atlas-engine";
import { persistEvidenceSource } from "./atlas-store";
import { sanitizeStorageId, type TenantWorkspace } from "./atlas-tenant";
import type { UploadIngestionJob } from "./atlas-upload";

const execFileAsync = promisify(execFile);

export type OcrJobStatus = "queued" | "running" | "failed" | "succeeded" | "dead";

export type PersistentUploadIngestionJob = Omit<UploadIngestionJob, "status"> & {
  status: OcrJobStatus;
  tenantId: string;
  workspaceId: string;
  workspacePath: string;
  rawAssetPath: string;
  rawSha256: string;
  contentType: string;
  label?: string;
  attempt: number;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  finishedAt?: string;
  lastError?: string;
  result?: {
    sourceId: string;
    candidateCount: number;
    spanCount: number;
    textBytes: number;
  };
};

export type OcrEngineInput = {
  bytes: Buffer;
  fileName: string;
  contentType: string;
  kind: UploadIngestionJob["kind"];
};

export type OcrEngine = {
  extractText(input: OcrEngineInput): Promise<string>;
};

export type EnqueueUploadIngestionJobInput = {
  ingestionPath: string;
  workspacePath: string;
  scope: Pick<TenantWorkspace, "tenantId" | "workspaceId">;
  job: UploadIngestionJob;
  label?: string;
  contentType: string;
  bytes: Buffer;
  now?: () => Date;
};

export type RunNextUploadIngestionJobInput = {
  ingestionPath: string;
  workspacePath: string;
  scope: Pick<TenantWorkspace, "tenantId" | "workspaceId">;
  ocr?: OcrEngine;
  persistSource?: (analysis: ImportAnalysis) => Promise<void>;
  now?: () => Date;
};

export type CliOcrEngineOptions = {
  tesseractPath?: string;
  pdftoppmPath?: string;
  language?: string;
  tmpRoot?: string;
  timeoutMs?: number;
};

function iso(now?: () => Date) {
  return (now?.() ?? new Date()).toISOString();
}

function sha256(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}

function rawAssetPathForJob(ingestionPath: string, jobId: string) {
  return join(dirname(ingestionPath), "assets", `${sanitizeStorageId(jobId, "job")}.bin`);
}

async function writeJobs(ingestionPath: string, jobs: PersistentUploadIngestionJob[]) {
  await mkdir(dirname(ingestionPath), { recursive: true });
  await writeFile(ingestionPath, `${JSON.stringify(jobs, null, 2)}\n`, "utf8");
}

export async function readUploadIngestionJobs(ingestionPath: string): Promise<PersistentUploadIngestionJob[]> {
  try {
    return JSON.parse(await readFile(ingestionPath, "utf8")) as PersistentUploadIngestionJob[];
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

export async function enqueueUploadIngestionJob(
  input: EnqueueUploadIngestionJobInput
): Promise<PersistentUploadIngestionJob> {
  const jobs = await readUploadIngestionJobs(input.ingestionPath);
  const existing = jobs.find((job) => job.id === input.job.id);
  if (existing) return existing;

  const rawAssetPath = rawAssetPathForJob(input.ingestionPath, input.job.id);
  await mkdir(dirname(rawAssetPath), { recursive: true });
  await writeFile(rawAssetPath, input.bytes);

  const at = iso(input.now);
  const persisted: PersistentUploadIngestionJob = {
    ...input.job,
    status: "queued",
    tenantId: input.scope.tenantId,
    workspaceId: input.scope.workspaceId,
    workspacePath: input.workspacePath,
    rawAssetPath,
    rawSha256: sha256(input.bytes),
    contentType: input.contentType,
    label: input.label,
    attempt: input.job.retryPolicy.attempt,
    createdAt: at,
    updatedAt: at
  };

  await writeJobs(input.ingestionPath, jobs.concat(persisted));
  return persisted;
}

function isRunnable(job: PersistentUploadIngestionJob) {
  return (job.status === "queued" || job.status === "failed") && job.attempt < job.retryPolicy.maxAttempts;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "OCR worker failed";
}

async function persistOcrAnalysis(input: {
  job: PersistentUploadIngestionJob;
  analysis: ImportAnalysis;
  workspacePath: string;
  persistSource?: (analysis: ImportAnalysis) => Promise<void>;
}) {
  if (input.persistSource) {
    await input.persistSource(input.analysis);
    return;
  }
  await persistEvidenceSource(input.analysis.source, input.workspacePath);
}

export async function runNextUploadIngestionJob(
  input: RunNextUploadIngestionJobInput
): Promise<PersistentUploadIngestionJob | undefined> {
  const jobs = await readUploadIngestionJobs(input.ingestionPath);
  const index = jobs.findIndex(isRunnable);
  if (index < 0) return undefined;

  const selected = jobs[index];
  if (!selected) return undefined;

  const startedAt = iso(input.now);
  jobs[index] = {
    ...selected,
    status: "running",
    startedAt,
    updatedAt: startedAt
  };
  await writeJobs(input.ingestionPath, jobs);

  try {
    const bytes = await readFile(selected.rawAssetPath);
    const text = (await (input.ocr ?? createCliOcrEngine()).extractText({
      bytes,
      fileName: selected.fileName,
      contentType: selected.contentType,
      kind: selected.kind
    })).trim();
    if (!text) {
      throw new Error("OCR returned empty text");
    }

    const analysis = importSourceText({
      label: selected.label?.trim() || selected.fileName,
      text
    });
    await persistOcrAnalysis({
      job: selected,
      analysis,
      workspacePath: input.workspacePath,
      persistSource: input.persistSource
    });

    const finishedAt = iso(input.now);
    const completed: PersistentUploadIngestionJob = {
      ...selected,
      status: "succeeded",
      attempt: selected.attempt + 1,
      retryPolicy: {
        ...selected.retryPolicy,
        attempt: selected.attempt + 1
      },
      startedAt,
      finishedAt,
      updatedAt: finishedAt,
      lastError: undefined,
      result: {
        sourceId: analysis.source.id,
        candidateCount: analysis.candidates.length,
        spanCount: analysis.source.spans?.length ?? 0,
        textBytes: Buffer.byteLength(analysis.source.text, "utf8")
      }
    };
    jobs[index] = completed;
    await writeJobs(input.ingestionPath, jobs);
    return completed;
  } catch (error) {
    const attempt = selected.attempt + 1;
    const failedAt = iso(input.now);
    const failed: PersistentUploadIngestionJob = {
      ...selected,
      status: attempt >= selected.retryPolicy.maxAttempts ? "dead" : "failed",
      attempt,
      retryPolicy: {
        ...selected.retryPolicy,
        attempt
      },
      startedAt,
      finishedAt: failedAt,
      updatedAt: failedAt,
      lastError: errorMessage(error)
    };
    jobs[index] = failed;
    await writeJobs(input.ingestionPath, jobs);
    return failed;
  }
}

async function runCommand(
  command: string,
  args: string[],
  options: { timeoutMs: number; maxBuffer?: number }
) {
  const result = await execFileAsync(command, args, {
    timeout: options.timeoutMs,
    maxBuffer: options.maxBuffer ?? 10 * 1024 * 1024
  });
  return result.stdout;
}

function inputExtension(input: OcrEngineInput) {
  const ext = extname(input.fileName).replace(/^\./, "");
  if (ext) return ext;
  if (input.kind === "pdf-ocr") return "pdf";
  if (input.contentType.includes("png")) return "png";
  if (input.contentType.includes("jpeg") || input.contentType.includes("jpg")) return "jpg";
  if (input.contentType.includes("webp")) return "webp";
  if (input.contentType.includes("tiff")) return "tiff";
  return "bin";
}

async function ocrImage(input: {
  imagePath: string;
  tesseractPath: string;
  language: string;
  timeoutMs: number;
}) {
  return runCommand(input.tesseractPath, [
    input.imagePath,
    "stdout",
    "-l",
    input.language
  ], {
    timeoutMs: input.timeoutMs
  });
}

export function createCliOcrEngine(options: CliOcrEngineOptions = {}): OcrEngine {
  const tesseractPath = options.tesseractPath ?? process.env.ATLAS_TESSERACT_BIN ?? "tesseract";
  const pdftoppmPath = options.pdftoppmPath ?? process.env.ATLAS_PDFTOPPM_BIN ?? "pdftoppm";
  const language = options.language ?? process.env.ATLAS_OCR_LANG ?? "kor+eng";
  const timeoutMs = options.timeoutMs ?? Number(process.env.ATLAS_OCR_TIMEOUT_MS || 120_000);

  return {
    async extractText(input) {
      const root = await mkdtemp(join(options.tmpRoot ?? tmpdir(), "atlas-ocr-"));
      try {
        const inputPath = join(root, `input.${inputExtension(input)}`);
        await writeFile(inputPath, input.bytes);

        if (input.kind === "pdf-ocr") {
          const outputPrefix = join(root, "page");
          await runCommand(pdftoppmPath, [
            "-r",
            "200",
            "-png",
            inputPath,
            outputPrefix
          ], {
            timeoutMs
          });
          const pageImages = (await readdir(root))
            .filter((name) => name.startsWith("page-") && name.endsWith(".png"))
            .sort()
            .map((name) => join(root, name));
          if (pageImages.length === 0) {
            throw new Error("PDF OCR renderer produced no page images");
          }

          const texts = await Promise.all(
            pageImages.map((imagePath) => ocrImage({
              imagePath,
              tesseractPath,
              language,
              timeoutMs
            }))
          );
          return texts.join("\n").trim();
        }

        if (input.kind === "image-ocr") {
          return (await ocrImage({
            imagePath: inputPath,
            tesseractPath,
            language,
            timeoutMs
          })).trim();
        }

        throw new Error(`Unsupported OCR job kind: ${input.kind}`);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
  };
}
