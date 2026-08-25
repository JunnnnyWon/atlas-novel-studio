import type {
  CanonCandidate,
  CanonKind,
  ContextAnswer,
  DraftReview,
  ManuscriptAssistAction,
  ManuscriptAssistResult,
  ManuscriptChapter,
  Project,
  ProjectSummary,
  Source,
} from "@/lib/atlas2/types";
import { atlasBetaTokenStorageKey, withAtlasClientAuth } from "@/lib/atlas-client-auth";
import { canUseKeepaliveBody, jsonFetchInit } from "@/lib/atlas2/manuscript-flush";

const BASE = "/api/atlas2";

function authenticated(init: RequestInit = {}) {
  const token = typeof window === "undefined" ? "" : window.localStorage.getItem(atlasBetaTokenStorageKey);
  return withAtlasClientAuth(init, token);
}

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, authenticated(jsonFetchInit(init)));
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || `요청 실패 (${res.status})`);
  return data as T;
}

async function downloadExport(id: string, format: "md" | "docx") {
  const res = await fetch(`${BASE}/projects/${id}/export?format=${format}`, authenticated());
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as { error?: string }).error || `요청 실패 (${res.status})`);
  }

  const blobUrl = URL.createObjectURL(await res.blob());
  const link = document.createElement("a");
  link.href = blobUrl;
  link.download = `atlas-submission.${format}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(blobUrl);
}

export type Meta = {
  llm: boolean;
  model: string;
  provider: "deepseek" | "gemini" | "upstage" | "local";
  embeddings: boolean;
  embeddingModel: string | null;
  routes?: {
    extract: string;
    context: string;
    review: string;
    overview: string;
    genesis: string;
    assist: string;
  };
};

export type ManuscriptPreview = {
  kind: "txt" | "md" | "docx" | "pdf" | "hwpx";
  filename: string;
  size: number;
  characterCount: number;
  chapterCount?: number;
  suggestedProjectTitle: string;
  suggestedChapterTitle: string;
  suggestionSource: "markdown-heading" | "filename" | "first-line" | "chapter-heading" | "fallback";
  warnings: string[];
};

export type ImportDestination = "manuscript" | "sources";
export type ImportItem = {
  id: string; batchId: string; projectId: string; order: number; filename: string; title: string;
  size: number; contentType: string; sha256: string; uploadStatus: string; importStatus: string;
  analysisStatus: string; characterCount: number; targetId: string | null; retryCount: number;
  analysisRetryCount: number; error: string | null; analysisError: string | null;
};
export type ImportBatch = {
  id: string; projectId: string; destination: ImportDestination; status: string; totalFiles: number;
  totalBytes: number; totalCharacters: number; completedFiles: number; failedFiles: number;
  createdAt: number; updatedAt: number; items: ImportItem[];
};

async function sha256(file: File) {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function manifest(files: File[]) {
  const items = [];
  for (let order = 0; order < files.length; order += 1) {
    const file = files[order];
    items.push({
      filename: file.name,
      title: file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim(),
      size: file.size,
      contentType: file.type || "application/octet-stream",
      sha256: await sha256(file),
      order,
    });
  }
  return items;
}

async function uploadBatchFiles(projectId: string, batch: ImportBatch, files: File[], onProgress?: (done: number, total: number) => void) {
  let cursor = 0;
  let done = 0;
  const workers = Array.from({ length: Math.min(3, files.length) }, async () => {
    while (cursor < files.length) {
      const index = cursor++;
      const item = batch.items.find((candidate) => candidate.order === index);
      if (!item) throw new Error("업로드 항목을 찾지 못했습니다.");
      if (item.uploadStatus === "uploaded") { done += 1; onProgress?.(done, files.length); continue; }
      const response = await fetch(`${BASE}/projects/${projectId}/import-batches/${batch.id}/items/${item.id}/content`, authenticated({
        method: "PUT",
        headers: { "Content-Type": files[index].type || "application/octet-stream" },
        body: files[index],
      }));
      if (!response.ok) {
        const payload = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(payload.error || `${files[index].name} 업로드에 실패했습니다.`);
      }
      done += 1;
      onProgress?.(done, files.length);
    }
  });
  await Promise.all(workers);
  return jsonFetch<{ batch: ImportBatch }>(`${BASE}/projects/${projectId}/import-batches/${batch.id}/complete`, { method: "POST" });
}

export const client = {
  meta: () => jsonFetch<Meta>(`${BASE}/meta`),

  listProjects: () => jsonFetch<{ projects: ProjectSummary[] }>(`${BASE}/projects`),

  deleteProject: (id: string) =>
    jsonFetch<{ ok: true }>(`${BASE}/projects/${id}`, { method: "DELETE" }),

  startProject: (topic: string) =>
    jsonFetch<{ project: Project; provider: string; fallback: boolean }>(`${BASE}/projects`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topic }),
    }),

  startFromManuscript: (input: { title: string; chapterTitle: string; content?: string; file?: File }) => {
    if (input.file) {
      const form = new FormData();
      form.append("file", input.file);
      form.append("title", input.title);
      form.append("chapterTitle", input.chapterTitle);
      return jsonFetch<{ project: Project }>(`${BASE}/projects/from-manuscript`, { method: "POST", body: form });
    }
    return jsonFetch<{ project: Project }>(`${BASE}/projects/from-manuscript`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: input.title, chapterTitle: input.chapterTitle, content: input.content || "" }),
    });
  },

  startFromBatch: async (title: string, files: File[], onProgress?: (done: number, total: number) => void) => {
    const items = await manifest(files);
    const created = await jsonFetch<{ project: Project; batch: ImportBatch }>(`${BASE}/projects/from-batch`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, destination: "manuscript", items }),
    });
    const completed = await uploadBatchFiles(created.project.id, created.batch, files, onProgress);
    return { project: created.project, batch: completed.batch };
  },

  createImportBatch: async (id: string, destination: ImportDestination, files: File[], onProgress?: (done: number, total: number) => void) => {
    const items = await manifest(files);
    const created = await jsonFetch<{ batch: ImportBatch }>(`${BASE}/projects/${id}/import-batches`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ destination, items }),
    });
    return uploadBatchFiles(id, created.batch, files, onProgress);
  },

  resumeImportBatch: async (id: string, batch: ImportBatch, files: File[], onProgress?: (done: number, total: number) => void) => {
    const items = await manifest(files);
    const matches = items.every((item) => batch.items.some((saved) => saved.order === item.order
      && saved.filename === item.filename && saved.size === item.size && saved.sha256 === item.sha256));
    if (!matches || items.length !== batch.items.length) throw new Error("중단된 업로드와 같은 파일을 다시 선택해 주세요.");
    return uploadBatchFiles(id, batch, files, onProgress);
  },

  listImportBatches: (id: string) => jsonFetch<{ batches: ImportBatch[] }>(`${BASE}/projects/${id}/import-batches`),
  getImportBatch: (id: string, batchId: string) => jsonFetch<{ batch: ImportBatch }>(`${BASE}/projects/${id}/import-batches/${batchId}`),
  analyzeImportBatch: (id: string, batchId: string) => jsonFetch<{ batch: ImportBatch }>(`${BASE}/projects/${id}/import-batches/${batchId}/analyze`, { method: "POST" }),
  retryImportBatch: (id: string, batchId: string) => jsonFetch<{ batch: ImportBatch }>(`${BASE}/projects/${id}/import-batches/${batchId}/retry`, { method: "POST" }),
  cancelImportBatch: (id: string, batchId: string) => jsonFetch<{ batch: ImportBatch }>(`${BASE}/projects/${id}/import-batches/${batchId}/cancel`, { method: "POST" }),

  previewManuscript: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return jsonFetch<ManuscriptPreview>(`${BASE}/projects/from-manuscript/preview`, { method: "POST", body: form });
  },

  previewPastedManuscript: (content: string) =>
    jsonFetch<ManuscriptPreview>(`${BASE}/projects/from-manuscript/preview`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content }),
    }),

  getProject: (id: string) => jsonFetch<{ project: Project; role: "viewer" | "writer" | "owner" }>(`${BASE}/projects/${id}`),

  suggestOverview: (id: string) =>
    jsonFetch<{ project: Project; retryable?: boolean; error?: string }>(`${BASE}/projects/${id}/overview/suggest`, { method: "POST" }),

  saveOverview: (id: string, body: Pick<Project, "title" | "genre" | "logline" | "premise" | "toneTags" | "characters" | "episodeSeeds">) =>
    jsonFetch<{ project: Project }>(`${BASE}/projects/${id}/overview`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),

  createChapter: (id: string, title?: string) =>
    jsonFetch<{ project: Project; chapter: ManuscriptChapter }>(`${BASE}/projects/${id}/manuscripts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    }),

  updateChapter: (
    id: string,
    chapterId: string,
    body: {
      baseVersion: number;
      title?: string;
      content?: string;
      contentRich?: Record<string, unknown> | null;
      order?: number;
      checkpoint?: "ai-apply" | "manual";
    },
    options?: { keepalive?: boolean }
  ) => {
    const encoded = JSON.stringify(body);
    return jsonFetch<{ project: Project; chapter: ManuscriptChapter }>(`${BASE}/projects/${id}/manuscripts/${chapterId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: encoded,
      ...(options?.keepalive && canUseKeepaliveBody(encoded) ? { keepalive: true } : {}),
    });
  },

  deleteChapter: (id: string, chapterId: string) =>
    jsonFetch<{ project: Project }>(`${BASE}/projects/${id}/manuscripts/${chapterId}`, { method: "DELETE" }),

  assistManuscript: (
    id: string,
    chapterId: string,
    input: { action: ManuscriptAssistAction; start: number; end: number; version: number }
  ) =>
    jsonFetch<{ result: ManuscriptAssistResult }>(`${BASE}/projects/${id}/manuscripts/${chapterId}/assist`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),

  analyzeChapter: (id: string, chapterId: string) =>
    jsonFetch<{ project: Project; candidates: CanonCandidate[]; fallback: boolean; fallbackReason?: string }>(
      `${BASE}/projects/${id}/manuscripts/${chapterId}/analyze`,
      { method: "POST" }
    ),

  ingestText: (id: string, label: string, text: string) =>
    jsonFetch<{ project: Project; source: Source; candidates: CanonCandidate[]; provider: string; fallback: boolean; fallbackReason?: string }>(
      `${BASE}/projects/${id}/ingest`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label, text }),
      }
    ),

  ingestFile: (id: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return jsonFetch<{ project: Project; source: Source; candidates: CanonCandidate[]; provider: string; fallback: boolean; fallbackReason?: string }>(
      `${BASE}/projects/${id}/ingest`,
      { method: "POST", body: form }
    );
  },

  decide: (
    id: string,
    candidateId: string,
    action: "approve" | "reject" | "edit",
    patch?: { title?: string; statement?: string; kind?: CanonKind }
  ) =>
    jsonFetch<{ project: Project; candidate: CanonCandidate }>(`${BASE}/projects/${id}/canon`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ candidateId, action, patch }),
    }),

  ask: (id: string, question: string) =>
    jsonFetch<{ answer: ContextAnswer }>(`${BASE}/projects/${id}/context`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question }),
    }),

  review: (id: string, draftLabel: string, draft: string) =>
    jsonFetch<{ review: DraftReview }>(`${BASE}/projects/${id}/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ draftLabel, draft }),
    }),

  downloadExport,
};
