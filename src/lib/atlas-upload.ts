import { importSourceText, type ImportAnalysis } from "./atlas-engine";
import { inflateRawSync } from "node:zlib";

export type TextUpload = {
  name?: string;
  type?: string;
  size?: number;
  arrayBuffer?: () => Promise<ArrayBuffer>;
  text: () => Promise<string>;
};

export const defaultMaxSourceTextBytes = 1_000_000;

export type ImportUploadedTextOptions = {
  maxBytes?: number;
};

export type UploadIngestionJob = {
  id: string;
  fileName: string;
  kind: "pdf-ocr" | "image-ocr" | "large-source";
  status: "queued";
  reason: "scanned_pdf_requires_ocr" | "image_requires_ocr" | "large_source_background_ingestion";
  retryPolicy: {
    maxAttempts: number;
    attempt: number;
  };
  chunking: {
    maxBytes: number;
    receivedBytes?: number;
  };
};

export type PlannedUploadImport =
  | {
      status: "ready";
      analysis: ImportAnalysis;
    }
  | {
      status: "queued";
      job: UploadIngestionJob;
    };

export type SourceTextLimitEnv = Record<string, string | undefined>;

export function resolveMaxSourceTextBytes(env: SourceTextLimitEnv = process.env): number {
  const configured = Number(env.ATLAS_MAX_SOURCE_TEXT_BYTES);
  return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : defaultMaxSourceTextBytes;
}

export function sourceTextExceedsMaxBytes(text: string, maxBytes: number): boolean {
  return Buffer.byteLength(text, "utf8") > maxBytes;
}

function extension(name?: string): string {
  const match = name?.toLowerCase().match(/\.([a-z0-9]+)$/);
  return match?.[1] ?? "";
}

function uploadKind(upload: TextUpload): "docx" | "hwpx" | "image" | "pdf" | "text" {
  const ext = extension(upload.name);
  const type = upload.type?.toLowerCase() ?? "";
  if (ext === "docx" || type.includes("wordprocessingml")) return "docx";
  if (ext === "hwpx" || type.includes("haansofthwpx")) return "hwpx";
  if (["jpg", "jpeg", "png", "webp", "tif", "tiff"].includes(ext) || type.startsWith("image/")) return "image";
  if (ext === "pdf" || type.includes("pdf")) return "pdf";
  return "text";
}

function stableJobId(upload: TextUpload, kind: UploadIngestionJob["kind"]) {
  const basis = `${upload.name ?? "upload"}:${upload.size ?? 0}:${kind}`;
  let hash = 0;
  for (let index = 0; index < basis.length; index += 1) {
    hash = (hash * 31 + basis.charCodeAt(index)) >>> 0;
  }
  return `ingest-${hash.toString(36)}`;
}

function backgroundJob(input: {
  upload: TextUpload;
  kind: UploadIngestionJob["kind"];
  reason: UploadIngestionJob["reason"];
  maxBytes: number;
}): UploadIngestionJob {
  return {
    id: stableJobId(input.upload, input.kind),
    fileName: input.upload.name ?? "upload",
    kind: input.kind,
    status: "queued",
    reason: input.reason,
    retryPolicy: {
      maxAttempts: 3,
      attempt: 0
    },
    chunking: {
      maxBytes: input.maxBytes,
      receivedBytes: input.upload.size
    }
  };
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'");
}

function xmlToText(xml: string): string {
  return decodeXmlEntities(
    xml
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

type ZipEntry = {
  name: string;
  content: Buffer;
};

function readZipEntries(buffer: Buffer): ZipEntry[] {
  const entries: ZipEntry[] = [];
  let offset = 0;

  while (offset + 30 <= buffer.length && buffer.readUInt32LE(offset) === 0x04034b50) {
    const method = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const uncompressedSize = buffer.readUInt32LE(offset + 22);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLength + extraLength;
    const dataEnd = dataStart + compressedSize;
    const name = buffer.subarray(nameStart, nameStart + nameLength).toString("utf8");
    const compressed = buffer.subarray(dataStart, dataEnd);
    const content = method === 8
      ? inflateRawSync(compressed)
      : method === 0
        ? compressed
        : Buffer.alloc(0);

    if (content.length > 0 || uncompressedSize === 0) {
      entries.push({ name, content });
    }

    offset = dataEnd;
  }

  return entries;
}

function extractZipXmlText(buffer: Buffer, kind: "docx" | "hwpx"): string {
  const entries = readZipEntries(buffer);
  const xmlEntries = entries.filter((entry) => {
    if (!entry.name.endsWith(".xml")) return false;
    if (kind === "docx") return entry.name === "word/document.xml" || entry.name.startsWith("word/");
    return entry.name.startsWith("Contents/") || entry.name.endsWith("section0.xml");
  });

  return xmlEntries
    .map((entry) => xmlToText(entry.content.toString("utf8")))
    .filter(Boolean)
    .join("\n")
    .trim();
}

function decodePdfLiteral(value: string): string {
  return value
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\\(/g, "(")
    .replace(/\\\)/g, ")")
    .replace(/\\\\/g, "\\");
}

function extractPdfText(buffer: Buffer): string {
  const content = buffer.toString("utf8");
  const literalTexts = Array.from(content.matchAll(/\(([^()]*)\)\s*Tj/g))
    .map((match) => decodePdfLiteral(match[1] ?? ""))
    .filter(Boolean);
  const arrayTexts = Array.from(content.matchAll(/\[((?:\s*\([^()]*\)\s*)+)]\s*TJ/g))
    .flatMap((match) => Array.from((match[1] ?? "").matchAll(/\(([^()]*)\)/g)).map((part) => decodePdfLiteral(part[1] ?? "")));

  return literalTexts.concat(arrayTexts).join(" ").replace(/\s+/g, " ").trim();
}

async function extractUploadText(upload: TextUpload): Promise<string> {
  const kind = uploadKind(upload);
  if (kind === "text") {
    return upload.text();
  }
  if (kind === "image") {
    throw new Error("Image upload requires OCR");
  }

  if (!upload.arrayBuffer) {
    throw new Error(`${kind.toUpperCase()} upload requires binary access`);
  }

  const buffer = Buffer.from(await upload.arrayBuffer());
  if (kind === "pdf") {
    return extractPdfText(buffer);
  }

  return extractZipXmlText(buffer, kind);
}

export async function importUploadedText(
  upload: TextUpload,
  label?: string,
  options: ImportUploadedTextOptions = {}
): Promise<ImportAnalysis> {
  const maxBytes = options.maxBytes ?? defaultMaxSourceTextBytes;

  if (typeof upload.size === "number" && upload.size > maxBytes) {
    throw new Error("Uploaded text exceeds max source size");
  }

  const text = (await extractUploadText(upload)).trim();

  if (!text) {
    throw new Error("Uploaded text is empty");
  }

  if (sourceTextExceedsMaxBytes(text, maxBytes)) {
    throw new Error("Uploaded text exceeds max source size");
  }

  return importSourceText({
    label: label?.trim() || upload.name?.trim() || "업로드 자료",
    text
  });
}

export async function planUploadedTextImport(
  upload: TextUpload,
  label?: string,
  options: ImportUploadedTextOptions = {}
): Promise<PlannedUploadImport> {
  const maxBytes = options.maxBytes ?? defaultMaxSourceTextBytes;
  const kind = uploadKind(upload);

  if (kind === "image") {
    return {
      status: "queued",
      job: backgroundJob({
        upload,
        kind: "image-ocr",
        reason: "image_requires_ocr",
        maxBytes
      })
    };
  }

  if (typeof upload.size === "number" && upload.size > maxBytes && kind !== "text") {
    return {
      status: "queued",
      job: backgroundJob({
        upload,
        kind: "large-source",
        reason: "large_source_background_ingestion",
        maxBytes
      })
    };
  }

  try {
    return {
      status: "ready",
      analysis: await importUploadedText(upload, label, { maxBytes })
    };
  } catch (error) {
    if (kind === "pdf" && error instanceof Error && error.message === "Uploaded text is empty") {
      return {
        status: "queued",
        job: backgroundJob({
          upload,
          kind: "pdf-ocr",
          reason: "scanned_pdf_requires_ocr",
          maxBytes
        })
      };
    }

    throw error;
  }
}
