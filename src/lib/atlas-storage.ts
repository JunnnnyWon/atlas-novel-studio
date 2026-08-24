import type { CanonFact, EvidenceSource } from "./atlas-data";
import type { AtlasAuditEvent, AtlasAuditEventInput } from "./atlas-audit";
import { appendAuditEvent, readAuditEvents } from "./atlas-audit";
import {
  applyCanonDecision,
  hydrateWorkspaceState,
  markCanonForSourceRevalidation,
  type CanonCandidate,
  type WorkspacePatch
} from "./atlas-engine";
import {
  persistCanonDecision,
  persistEvidenceSource,
  readWorkspacePatch,
  writeWorkspacePatch
} from "./atlas-store";
import {
  createHashEmbeddingProvider,
  embedTextWithProvider,
  toPgVectorLiteral,
  type AtlasEmbeddingProvider
} from "./atlas-embeddings";

export type WorkspaceStorageKind = "file" | "postgres";
export type WorkspaceStorageVectorMode = "off" | "pgvector";

export type WorkspaceStorageScope = {
  tenantId: string;
  workspaceId: string;
};

export type WorkspaceStorage = {
  kind: WorkspaceStorageKind;
  readWorkspacePatch(workspacePath: string, scope?: WorkspaceStorageScope): Promise<WorkspacePatch>;
  writeWorkspacePatch(
    patch: WorkspacePatch,
    workspacePath: string,
    scope?: WorkspaceStorageScope
  ): Promise<WorkspacePatch>;
  persistEvidenceSource(
    source: EvidenceSource,
    workspacePath: string,
    scope?: WorkspaceStorageScope
  ): Promise<WorkspacePatch>;
  persistCanonDecision(
    input: {
      source?: EvidenceSource;
      candidate: CanonCandidate;
      decision: "approve" | "reject";
    },
    workspacePath: string,
    scope?: WorkspaceStorageScope
  ): Promise<WorkspacePatch>;
  appendAuditEvent(
    input: AtlasAuditEventInput,
    auditPath: string,
    scope?: WorkspaceStorageScope
  ): Promise<AtlasAuditEvent>;
  readAuditEvents(auditPath: string, scope?: WorkspaceStorageScope): Promise<AtlasAuditEvent[]>;
};

type StorageEnv = Record<string, string | undefined>;
let storageOverride: WorkspaceStorage | undefined;

export type WorkspaceStorageQueryResult = {
  rows: Array<Record<string, unknown>>;
};

export type WorkspaceStorageQuery = (
  text: string,
  values?: unknown[]
) => Promise<WorkspaceStorageQueryResult>;

export type PostgresWorkspaceStorageOptions = {
  databaseUrl?: string;
  query?: WorkspaceStorageQuery;
  vectorMode?: WorkspaceStorageVectorMode;
  embeddingProvider?: AtlasEmbeddingProvider;
};

function currentEnv(): StorageEnv {
  return typeof process === "undefined" ? {} : process.env;
}

function vectorModeFromEnv(env: StorageEnv = currentEnv()): WorkspaceStorageVectorMode {
  return env.ATLAS_VECTOR_RETRIEVAL_MODE?.trim().toLowerCase() === "pgvector" ? "pgvector" : "off";
}

export function createFileWorkspaceStorage(): WorkspaceStorage {
  return {
    kind: "file",
    readWorkspacePatch: (workspacePath) => readWorkspacePatch(workspacePath),
    writeWorkspacePatch: (patch, workspacePath) => writeWorkspacePatch(patch, workspacePath),
    persistEvidenceSource: (source, workspacePath) => persistEvidenceSource(source, workspacePath),
    persistCanonDecision: (input, workspacePath) => persistCanonDecision(input, workspacePath),
    appendAuditEvent: (input, auditPath) => appendAuditEvent(input, auditPath),
    readAuditEvents: (auditPath) => readAuditEvents(auditPath)
  };
}

export function workspaceStorageScope(workspace: WorkspaceStorageScope): WorkspaceStorageScope {
  return {
    tenantId: workspace.tenantId,
    workspaceId: workspace.workspaceId
  };
}

let cachedPool:
  | {
      databaseUrl: string;
      query: WorkspaceStorageQuery;
    }
  | undefined;

function createDefaultPostgresQuery(databaseUrl: string): WorkspaceStorageQuery {
  if (cachedPool?.databaseUrl === databaseUrl) {
    return cachedPool.query;
  }

  const query: WorkspaceStorageQuery = async (text, values = []) => {
    const { Pool } = await import("pg");
    const pool = new Pool({ connectionString: databaseUrl });
    cachedPool = {
      databaseUrl,
      query: (queryText, queryValues = []) =>
        pool.query(queryText, queryValues) as Promise<WorkspaceStorageQueryResult>
    };
    return cachedPool.query(text, values);
  };

  cachedPool = {
    databaseUrl,
    query
  };
  return query;
}

function workspaceScope(scope?: WorkspaceStorageScope): WorkspaceStorageScope {
  return {
    tenantId: scope?.tenantId ?? "demo",
    workspaceId: scope?.workspaceId ?? "default"
  };
}

function sanitizePatch(patch: WorkspacePatch): WorkspacePatch {
  return hydrateWorkspaceState(JSON.stringify(patch));
}

function rowPatch(row: Record<string, unknown> | undefined): WorkspacePatch {
  if (!row) {
    return { sources: [], canonFacts: [] };
  }

  return hydrateWorkspaceState(JSON.stringify(row.patch ?? null));
}

function sourceSearchText(source: EvidenceSource): string {
  return [source.label, source.text, source.tags.join(" ")].filter(Boolean).join(" ");
}

function canonEdgeText(fact: CanonFact, source?: EvidenceSource): string {
  return source?.text || `${fact.subject} ${fact.predicate} ${fact.object}`;
}

export function createPostgresWorkspaceStorage(
  options: PostgresWorkspaceStorageOptions = {}
): WorkspaceStorage {
  const databaseUrl = options.databaseUrl ?? currentEnv().DATABASE_URL;
  const query = options.query ?? createDefaultPostgresQuery(databaseUrl ?? "");
  const vectorMode = options.vectorMode ?? vectorModeFromEnv();
  const embeddingProvider = options.embeddingProvider ?? createHashEmbeddingProvider();

  async function syncRetrievalIndexes(patch: WorkspacePatch, scope: WorkspaceStorageScope) {
    const sourceIds = patch.sources.map((source) => source.id);
    const edgeIds = patch.canonFacts.map((fact) => fact.id);
    const sourcesById = new Map(patch.sources.map((source) => [source.id, source]));

    await query(
      `DELETE FROM atlas_source_index
       WHERE tenant_id = $1
         AND workspace_id = $2
         AND NOT (source_id = ANY($3::text[]))`,
      [scope.tenantId, scope.workspaceId, sourceIds]
    );
    await query(
      `DELETE FROM atlas_canon_edges
       WHERE tenant_id = $1
         AND workspace_id = $2
         AND NOT (edge_id = ANY($3::text[]))`,
      [scope.tenantId, scope.workspaceId, edgeIds]
    );
    if (vectorMode === "pgvector") {
      await query(
        `DELETE FROM atlas_source_vectors
         WHERE tenant_id = $1
           AND workspace_id = $2
           AND NOT (source_id = ANY($3::text[]))`,
        [scope.tenantId, scope.workspaceId, sourceIds]
      );
    }

    await Promise.all(
      patch.sources.map((source) =>
        query(
          `INSERT INTO atlas_source_index (
             tenant_id, workspace_id, source_id, label, kind, text, tags,
             search_text, score, reason, retrieval_methods, updated_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7::text[], $8, $9, $10, $11::text[], NOW())
           ON CONFLICT (tenant_id, workspace_id, source_id)
           DO UPDATE SET
             label = EXCLUDED.label,
             kind = EXCLUDED.kind,
             text = EXCLUDED.text,
             tags = EXCLUDED.tags,
             search_text = EXCLUDED.search_text,
             score = EXCLUDED.score,
             reason = EXCLUDED.reason,
             retrieval_methods = EXCLUDED.retrieval_methods,
             updated_at = NOW()`,
          [
            scope.tenantId,
            scope.workspaceId,
            source.id,
            source.label,
            source.kind,
            source.text,
            source.tags,
            sourceSearchText(source),
            32,
            `source index: ${source.label}`,
            ["exact", "vector"]
          ]
        )
      )
    );

    if (vectorMode === "pgvector") {
      await Promise.all(
        patch.sources.map(async (source) =>
          query(
            `INSERT INTO atlas_source_vectors (
               tenant_id, workspace_id, source_id, embedding, embedding_model, updated_at
             )
             VALUES ($1, $2, $3, $4::vector, $5, NOW())
             ON CONFLICT (tenant_id, workspace_id, source_id)
             DO UPDATE SET
               embedding = EXCLUDED.embedding,
               embedding_model = EXCLUDED.embedding_model,
               updated_at = NOW()`,
            [
              scope.tenantId,
              scope.workspaceId,
              source.id,
              toPgVectorLiteral(await embedTextWithProvider(embeddingProvider, sourceSearchText(source))),
              embeddingProvider.model
            ]
          )
        )
      );
    }

    await Promise.all(
      patch.canonFacts.map((fact) => {
        const source = sourcesById.get(fact.sourceId);
        return query(
          `INSERT INTO atlas_canon_edges (
             tenant_id, workspace_id, edge_id, subject, predicate, object,
             source_id, label, text, tags, score, reason, retrieval_methods, updated_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::text[], $11, $12, $13::text[], NOW())
           ON CONFLICT (tenant_id, workspace_id, edge_id)
           DO UPDATE SET
             subject = EXCLUDED.subject,
             predicate = EXCLUDED.predicate,
             object = EXCLUDED.object,
             source_id = EXCLUDED.source_id,
             label = EXCLUDED.label,
             text = EXCLUDED.text,
             tags = EXCLUDED.tags,
             score = EXCLUDED.score,
             reason = EXCLUDED.reason,
             retrieval_methods = EXCLUDED.retrieval_methods,
             updated_at = NOW()`,
          [
            scope.tenantId,
            scope.workspaceId,
            fact.id,
            fact.subject,
            fact.predicate,
            fact.object,
            fact.sourceId,
            source?.label ?? fact.sourceId,
            canonEdgeText(fact, source),
            fact.tags,
            fact.status === "confirmed" ? 64 : 32,
            `${fact.status} canon edge`,
            ["graph"]
          ]
        );
      })
    );
  }

  async function readWorkspace(_workspacePath: string, scope?: WorkspaceStorageScope) {
    const selected = workspaceScope(scope);
    const result = await query(
      `SELECT patch
       FROM atlas_workspaces
       WHERE tenant_id = $1 AND workspace_id = $2
       LIMIT 1`,
      [selected.tenantId, selected.workspaceId]
    );

    return rowPatch(result.rows[0]);
  }

  async function writeWorkspace(
    patch: WorkspacePatch,
    _workspacePath: string,
    scope?: WorkspaceStorageScope
  ) {
    const selected = workspaceScope(scope);
    const current = await readWorkspace(_workspacePath, scope);
    const sanitized = sanitizePatch(markCanonForSourceRevalidation(current, patch));
    const result = await query(
      `INSERT INTO atlas_workspaces (tenant_id, workspace_id, patch, updated_at)
       VALUES ($1, $2, $3::jsonb, NOW())
       ON CONFLICT (tenant_id, workspace_id)
       DO UPDATE SET patch = EXCLUDED.patch, updated_at = NOW()
       RETURNING patch`,
      [selected.tenantId, selected.workspaceId, sanitized]
    );

    const storedPatch = result.rows[0] ? rowPatch(result.rows[0]) : sanitized;
    await syncRetrievalIndexes(storedPatch, selected);
    return storedPatch;
  }

  async function persistSource(
    source: EvidenceSource,
    workspacePath: string,
    scope?: WorkspaceStorageScope
  ) {
    const current = await readWorkspace(workspacePath, scope);
    const selected = workspaceScope(scope);
    if (current.sources.some((storedSource) => storedSource.id === source.id)) {
      await syncRetrievalIndexes(current, selected);
      return current;
    }

    return writeWorkspace(
      {
        sources: current.sources.concat(source),
        canonFacts: current.canonFacts
      },
      workspacePath,
      scope
    );
  }

  async function persistCanon(
    input: {
      source?: EvidenceSource;
      candidate: CanonCandidate;
      decision: "approve" | "reject";
    },
    workspacePath: string,
    scope?: WorkspaceStorageScope
  ) {
    const current = await readWorkspace(workspacePath, scope);
    const sources =
      input.source && !current.sources.some((source) => source.id === input.source?.id)
        ? current.sources.concat(input.source)
        : current.sources;

    return writeWorkspace(
      applyCanonDecision({
        projectPatch: {
          sources,
          canonFacts: current.canonFacts
        },
        candidate: input.candidate,
        decision: input.decision
      }),
      workspacePath,
      scope
    );
  }

  async function appendAudit(
    input: AtlasAuditEventInput,
    _auditPath: string,
    scope?: WorkspaceStorageScope
  ) {
    const selected = workspaceScope(scope);
    const event: AtlasAuditEvent = {
      at: input.at ?? new Date().toISOString(),
      tenantId: selected.tenantId,
      workspaceId: selected.workspaceId,
      type: input.type,
      actor: input.actor,
      payload: input.payload
    };
    const result = await query(
      `INSERT INTO atlas_audit_events (tenant_id, workspace_id, event, created_at)
       VALUES ($1, $2, $3::jsonb, $4::timestamptz)
       RETURNING event`,
      [selected.tenantId, selected.workspaceId, event, event.at]
    );

    return (result.rows[0]?.event as AtlasAuditEvent | undefined) ?? event;
  }

  async function readAudit(_auditPath: string, scope?: WorkspaceStorageScope) {
    const selected = workspaceScope(scope);
    const result = await query(
      `SELECT event
       FROM atlas_audit_events
       WHERE tenant_id = $1 AND workspace_id = $2
       ORDER BY created_at ASC, id ASC`,
      [selected.tenantId, selected.workspaceId]
    );

    return result.rows.map((row) => row.event as AtlasAuditEvent);
  }

  return {
    kind: "postgres",
    readWorkspacePatch: readWorkspace,
    writeWorkspacePatch: writeWorkspace,
    persistEvidenceSource: persistSource,
    persistCanonDecision: persistCanon,
    appendAuditEvent: appendAudit,
    readAuditEvents: readAudit
  };
}

export function resolveWorkspaceStorage(input?: { env?: StorageEnv }): WorkspaceStorage {
  if (storageOverride) {
    return storageOverride;
  }

  const env = input?.env ?? currentEnv();
  return env.DATABASE_URL?.trim()
    ? createPostgresWorkspaceStorage({ databaseUrl: env.DATABASE_URL })
    : createFileWorkspaceStorage();
}

export function setWorkspaceStorageForTests(storage: WorkspaceStorage | undefined) {
  storageOverride = storage;
}
