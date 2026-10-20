import type {
  AskKind,
  AskSelection,
  CanonCandidate,
  CanonKind,
  ContextAnswer,
  DraftReview,
  ManuscriptAssistAction,
  ManuscriptAssistResult,
  ManuscriptChapter,
  ManuscriptRevision,
  Project,
  ProjectSummary,
  RecoveryDraft,
  ReviewJob,
  Source,
} from "@/lib/atlas2/types";
import { withAtlasClientAuth } from "@/lib/atlas-client-auth";
import type { RevisionSummary } from "@/lib/atlas2/revision-history";
import { canUseKeepaliveBody, jsonFetchInit } from "@/lib/atlas2/manuscript-flush";
import { atlasDeviceId } from "@/lib/atlas2/local-recovery";

const BASE = "/api/atlas2";

function authenticated(init: RequestInit = {}) {
  return withAtlasClientAuth(init);
}

export type SlimChapterResponse = {
  chapter: {
    id: string;
    version: number;
    updatedAt: number;
    order?: number;
    workflowStatus?: string;
    targetCharacters?: number;
    deadlineAt?: number;
    publishedAt?: number;
    povCharacter?: string;
    chapterGoal?: string;
    authorNote?: string;
    hookNote?: string;
  };
  serverVersion: number;
};

export type ServerChapterSnapshot = {
  id: string;
  title: string;
  content: string;
  contentRich: Record<string, unknown> | null;
  version: number;
  updatedAt: number;
};

export class ChapterVersionConflictError extends Error {
  recoveryDraftId?: string;
  serverChapter: ServerChapterSnapshot;
  constructor(data: { error?: string; recoveryDraftId?: string; serverChapter: ServerChapterSnapshot }) {
    super(data.error || "version-conflict");
    this.name = "ChapterVersionConflictError";
    this.recoveryDraftId = data.recoveryDraftId;
    this.serverChapter = data.serverChapter;
  }
}

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, authenticated(jsonFetchInit(init)));
  const data = await res.json().catch(() => ({}));
  if (res.status === 409 && (data as { error?: string }).error === "version-conflict" && (data as { serverChapter?: ServerChapterSnapshot }).serverChapter) {
    throw new ChapterVersionConflictError(data as { error?: string; recoveryDraftId?: string; serverChapter: ServerChapterSnapshot });
  }
  if (!res.ok) throw new Error((data as { error?: string }).error || `요청 실패 (${res.status})`);
  return data as T;
}

export async function collectCursorPages<T>(
  fetchPage: (cursor?: string | null) => Promise<{ items: T[]; nextCursor: string | null }>,
  cap = 400,
): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | null | undefined;
  while (items.length < cap) {
    const page = await fetchPage(cursor);
    items.push(...page.items);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return items;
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

  listProjects: (archived = false) =>
    jsonFetch<{ projects: ProjectSummary[] }>(`${BASE}/projects${archived ? "?archived=1" : ""}`),

  deleteProject: (id: string) =>
    jsonFetch<{ ok: true }>(`${BASE}/projects/${id}`, { method: "DELETE" }),

  unarchiveProject: (id: string) =>
    jsonFetch<{ ok: true }>(`${BASE}/projects/${id}/unarchive`, { method: "POST" }),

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

  createImportBatch: async (
    id: string,
    destination: ImportDestination,
    files: File[],
    onProgress?: (done: number, total: number) => void,
    options?: { titles?: string[]; forceDuplicate?: boolean },
  ) => {
    const items = (await manifest(files)).map((item, index) => ({
      ...item,
      title: options?.titles?.[index] || item.title,
      forceDuplicate: options?.forceDuplicate,
    }));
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

  getChapter: (id: string, chapterId: string) =>
    jsonFetch<{ chapter: ManuscriptChapter }>(`${BASE}/projects/${id}/manuscripts/${chapterId}`),

  listRevisions: (id: string, chapterId: string) =>
    jsonFetch<{ revisions: RevisionSummary[] }>(`${BASE}/projects/${id}/manuscripts/${chapterId}/revisions`),

  getRevision: (id: string, chapterId: string, revisionId: string) =>
    jsonFetch<{ revision: ManuscriptRevision }>(`${BASE}/projects/${id}/manuscripts/${chapterId}/revisions/${revisionId}`),

  listChapters: (id: string, cursor?: string | null) =>
    jsonFetch<{ items: ManuscriptChapter[]; nextCursor: string | null }>(`${BASE}/projects/${id}/chapters${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`),

  listCanon: (id: string, query?: { cursor?: string | null; status?: string; kind?: string; through?: number }) => {
    const params = new URLSearchParams();
    if (query?.cursor) params.set("cursor", query.cursor);
    if (query?.status) params.set("status", query.status);
    if (query?.kind) params.set("kind", query.kind);
    if (typeof query?.through === "number") params.set("through", String(query.through));
    const suffix = params.toString();
    return jsonFetch<{ items: CanonCandidate[]; nextCursor: string | null }>(`${BASE}/projects/${id}/canon${suffix ? `?${suffix}` : ""}`);
  },

  listSources: (id: string, query?: { cursor?: string | null; state?: string }) => {
    const params = new URLSearchParams();
    if (query?.cursor) params.set("cursor", query.cursor);
    if (query?.state) params.set("state", query.state);
    const suffix = params.toString();
    return jsonFetch<{ items: Source[]; nextCursor: string | null }>(`${BASE}/projects/${id}/sources${suffix ? `?${suffix}` : ""}`);
  },

  listReviews: (id: string, cursor?: string | null) =>
    jsonFetch<{ items: DraftReview[]; nextCursor: string | null }>(`${BASE}/projects/${id}/reviews${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`),

  listAnswers: (id: string, query?: { cursor?: string | null; threadId?: string }) => {
    const params = new URLSearchParams();
    if (query?.cursor) params.set("cursor", query.cursor);
    if (query?.threadId) params.set("threadId", query.threadId);
    const suffix = params.toString();
    return jsonFetch<{ items: ContextAnswer[]; nextCursor: string | null }>(`${BASE}/projects/${id}/answers${suffix ? `?${suffix}` : ""}`);
  },

  suggestOverview: (id: string) =>
    jsonFetch<{ project: Project; retryable?: boolean; error?: string }>(`${BASE}/projects/${id}/overview/suggest`, { method: "POST" }),

  saveOverview: (id: string, body: Pick<Project, "title" | "genre" | "logline" | "premise" | "toneTags" | "characters" | "episodeSeeds"> & { styleGuide?: string[] }) =>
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
      checkpoint?: "ai-apply" | "manual" | "autosave-checkpoint" | "conflict-recovery";
      deviceId?: string;
      workflowStatus?: ManuscriptChapter["workflowStatus"];
      targetCharacters?: number | null;
      deadlineAt?: number | null;
      publishedAt?: number | null;
      povCharacter?: string | null;
      chapterGoal?: string | null;
      authorNote?: string | null;
      hookNote?: string | null;
    },
    options?: { keepalive?: boolean }
  ) => {
    const encoded = JSON.stringify({ ...body, deviceId: body.deviceId || atlasDeviceId() });
    return jsonFetch<SlimChapterResponse>(`${BASE}/projects/${id}/manuscripts/${chapterId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "x-atlas-device-id": atlasDeviceId() },
      body: encoded,
      ...(options?.keepalive && canUseKeepaliveBody(encoded) ? { keepalive: true } : {}),
    });
  },

  restoreChapter: (id: string, chapterId: string) =>
    jsonFetch<{ project: Project }>(`${BASE}/projects/${id}/manuscripts/${chapterId}/restore`, { method: "POST" }),

  listRecoveryDrafts: (id: string) =>
    jsonFetch<{ drafts: Array<{ id: string; chapterId: string; createdAt: number }> }>(`${BASE}/projects/${id}/recovery-drafts?status=open`),

  getRecoveryDraft: (id: string, rid: string) =>
    jsonFetch<{ draft: RecoveryDraft }>(`${BASE}/projects/${id}/recovery-drafts/${rid}`),

  resolveRecoveryDraft: (
    id: string,
    rid: string,
    resolution: "keep-local" | "use-server" | "merged",
    patch?: { title?: string; content?: string; contentRich?: Record<string, unknown> | null },
  ) =>
    jsonFetch<{ ok: true; chapter?: SlimChapterResponse["chapter"]; serverVersion?: number }>(
      `${BASE}/projects/${id}/recovery-drafts/${rid}/resolve`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ resolution, ...patch }) },
    ),

  discardRecoveryDraft: (id: string, rid: string) =>
    jsonFetch<{ ok: true }>(`${BASE}/projects/${id}/recovery-drafts/${rid}`, { method: "DELETE" }),

  deleteChapter: (id: string, chapterId: string, options?: { permanent?: boolean }) =>
    jsonFetch<{ project: Project }>(`${BASE}/projects/${id}/manuscripts/${chapterId}${options?.permanent ? "?permanent=1" : ""}`, { method: "DELETE" }),

  mergeChapters: (id: string, chapterId: string, withChapterId: string) =>
    jsonFetch<{ project: Project; chapter: { id: string; version: number; updatedAt: number } }>(
      `${BASE}/projects/${id}/manuscripts/${chapterId}/merge`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ withChapterId }) },
    ),

  splitChapter: (id: string, chapterId: string, input: { baseVersion: number; blockIndex?: number; blockIndexes?: number[]; title?: string }) =>
    jsonFetch<{
      project: Project;
      chapter: { id: string; version: number; updatedAt: number };
      created: { id: string; title: string; order: number };
      createdAll: Array<{ id: string; title: string; order: number }>;
    }>(
      `${BASE}/projects/${id}/manuscripts/${chapterId}/split`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) },
    ),

  patchReviewIssue: (id: string, input: { reviewId: string; issueId: string; resolution: "open" | "ignored" | "resolved" | "reported" }) =>
    jsonFetch<{ ok: true; issue: { id: string; resolution?: string } }>(`${BASE}/projects/${id}/reviews/issues`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),

  deleteReview: (id: string, reviewId: string) =>
    jsonFetch<{ ok: true }>(`${BASE}/projects/${id}/reviews?reviewId=${encodeURIComponent(reviewId)}`, { method: "DELETE" }),

  applyManuscriptAssist: (
    id: string,
    chapterId: string,
    input: { suggestionId: string; alternative: string; contentRich?: Record<string, unknown> | null }
  ) =>
    jsonFetch<SlimChapterResponse>(`${BASE}/projects/${id}/manuscripts/${chapterId}/assist/apply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),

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
    jsonFetch<{ project: Project; chapter?: ManuscriptChapter; candidates: CanonCandidate[]; fallback: boolean; fallbackReason?: string }>(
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
    action: "approve" | "reject" | "edit" | "retire" | "reopen" | "update-approved",
    patch?: {
      title?: string;
      statement?: string;
      kind?: CanonKind;
      detail?: string;
      tags?: string[];
      validFromChapterOrder?: number | null;
      validToChapterOrder?: number | null;
      revealedAtChapterOrder?: number | null;
      knownByCharacterIds?: string[];
      supersedesCanonId?: string | null;
    }
  ) =>
    jsonFetch<{ project: Project; candidate: CanonCandidate }>(`${BASE}/projects/${id}/canon`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ candidateId, action, patch }),
    }),

  createCanon: (
    id: string,
    patch: {
      title: string;
      statement: string;
      kind?: CanonKind;
      detail?: string;
      tags?: string[];
      validFromChapterOrder?: number;
      validToChapterOrder?: number;
      revealedAtChapterOrder?: number;
      knownByCharacterIds?: string[];
      supersedesCanonId?: string;
    },
  ) =>
    jsonFetch<{ project: Project; candidate: CanonCandidate }>(`${BASE}/projects/${id}/canon`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "create", patch }),
    }),

  ask: (id: string, question: string, extra?: {
    threadId?: string;
    parentAnswerId?: string;
    scope?: ContextAnswer["scope"];
    currentChapterId?: string;
    kind?: AskKind;
    selection?: AskSelection;
  }) =>
    jsonFetch<{ answer: ContextAnswer }>(`${BASE}/projects/${id}/context`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, ...extra }),
    }),

  answerFeedback: (id: string, feedbackAnswerId: string, feedback: "helpful" | "unhelpful" | null) =>
    jsonFetch<{ answer: ContextAnswer }>(`${BASE}/projects/${id}/context`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ feedbackAnswerId, feedback }),
    }),

  pinAnswer: (id: string, pinAnswerId: string, pinned = true) =>
    jsonFetch<{ answer: ContextAnswer }>(`${BASE}/projects/${id}/context`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pinAnswerId, pinned }),
    }),

  review: (id: string, draftLabel: string, draft: string) =>
    jsonFetch<{ review: DraftReview }>(`${BASE}/projects/${id}/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ draftLabel, draft }),
    }),

  startReviewJob: (id: string, input: { chapterId?: string; draftLabel?: string; draft?: string }) =>
    jsonFetch<{ job: ReviewJob; approvedCanonCount: number; revalidationExcludedCount: number }>(
      `${BASE}/projects/${id}/review-jobs`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) },
    ),

  getReviewJob: (id: string, jobId: string) =>
    jsonFetch<{ job: ReviewJob; approvedCanonCount: number; revalidationExcludedCount: number }>(
      `${BASE}/projects/${id}/review-jobs/${jobId}`,
    ),

  createExport: async (
    id: string,
    body: {
      format: "md" | "docx" | "json";
      preset?: "contest" | "cp-review" | "serial-proposal" | "backup";
      include?: {
        overview?: boolean;
        characters?: boolean;
        canon?: boolean;
        foreshadowing?: boolean;
        chapterSummaries?: boolean;
        manuscripts?: boolean;
      };
      manuscripts?: boolean;
      chapterIds?: string[];
      firstN?: number;
      includeUnverifiedCanon?: boolean;
      jsonBackup?: boolean;
    },
  ) => {
    const res = await fetch(`${BASE}/projects/${id}/exports`, authenticated(jsonFetchInit({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })));
    if (res.status === 409) {
      const data = await res.json().catch(() => ({})) as { error?: string; unverifiedCount?: number };
      throw Object.assign(new Error(data.error || "확인되지 않은 설정이 있습니다."), { unverifiedCount: data.unverifiedCount, status: 409 });
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error((data as { error?: string }).error || `요청 실패 (${res.status})`);
    }
    if (body.format === "json") return res.json();
    const blobUrl = URL.createObjectURL(await res.blob());
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = `atlas-submission.${body.format}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(blobUrl);
  },

  startFromBackup: (backup: unknown) =>
    jsonFetch<{ project: Project }>(`${BASE}/projects/from-backup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(backup),
    }),

  overwriteFromBackup: (id: string, backup: unknown) =>
    jsonFetch<{ project: Project }>(`${BASE}/projects/${id}/from-backup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ backup, confirm: true }),
    }),

  listMembers: (id: string) =>
    jsonFetch<{
      members: Array<{ id: string; email: string | null; displayName: string | null; role: "viewer" | "writer" | "owner" }>;
      role: "viewer" | "writer" | "owner";
      membershipsEnabled: boolean;
    }>(`${BASE}/projects/${id}/members`),

  inviteMember: (id: string, email: string, role: "viewer" | "writer") =>
    jsonFetch<{ invitation: { id: string; email: string; role: string } }>(`${BASE}/projects/${id}/members`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, role }),
    }),

  updateMemberRole: (id: string, userId: string, role: "viewer" | "writer" | "owner") =>
    jsonFetch<{ membership: { userId: string; role: string } }>(`${BASE}/projects/${id}/members/${userId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role }),
    }),

  removeMember: (id: string, userId: string) =>
    jsonFetch<{ ok: true }>(`${BASE}/projects/${id}/members/${userId}`, { method: "DELETE" }),

  listNotes: (id: string, chapterId?: string) =>
    jsonFetch<{ notes: Array<{
      id: string;
      chapterId: string;
      start: number;
      end: number;
      kind: "comment" | "suggestion";
      body: string;
      status: "open" | "accepted" | "dismissed";
      authorId: string;
      selectedText: string;
      createdAt: number;
    }> }>(`${BASE}/projects/${id}/notes${chapterId ? `?chapterId=${encodeURIComponent(chapterId)}` : ""}`),

  createNote: (id: string, input: { chapterId: string; start: number; end: number; kind: "comment" | "suggestion"; body: string }) =>
    jsonFetch<{ note: { id: string } }>(`${BASE}/projects/${id}/notes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),

  acceptNote: (id: string, noteId: string, input?: { contentRich?: Record<string, unknown> | null; content?: string }) =>
    jsonFetch<{ ok: true; chapter: { id: string; version: number; updatedAt: number } }>(
      `${BASE}/projects/${id}/notes/${noteId}`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input || {}) },
    ),

  dismissNote: (id: string, noteId: string) =>
    jsonFetch<{ note: { id: string; status: string } }>(`${BASE}/projects/${id}/notes/${noteId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "dismissed" }),
    }),

  listAudit: (id: string) =>
    jsonFetch<{ events: Array<{
      id: string;
      actorId: string;
      action: string;
      candidateId?: string;
      chapterId?: string;
      rangeHash?: string;
      createdAt: number;
    }> }>(`${BASE}/projects/${id}/audit`),

  downloadExport,
};
