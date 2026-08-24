import type { AtlasProject } from "./atlas-data";
import {
  retrieveHybridContext,
  type HybridRetrievalResult,
  type MemorySource,
  type RetrievalMethod,
  type RetrievalTrace
} from "./atlas-memory";
import {
  createHashEmbeddingProvider,
  embedTextWithProvider,
  toPgVectorLiteral,
  type AtlasEmbeddingProvider
} from "./atlas-embeddings";

export type ContextRetrieverKind = "local" | "postgres";
export type ContextRetrieverVectorMode = "off" | "pgvector";

export type ContextRetrieverScope = {
  tenantId: string;
  workspaceId: string;
};

export type ContextRetriever = {
  kind: ContextRetrieverKind;
  retrieve(input: {
    query: string;
    project: AtlasProject;
    scope?: ContextRetrieverScope;
  }): Promise<HybridRetrievalResult>;
};

export type ContextRetrieverQueryResult = {
  rows: Array<Record<string, unknown>>;
};

export type ContextRetrieverQuery = (
  text: string,
  values?: unknown[]
) => Promise<ContextRetrieverQueryResult>;

export type PostgresContextRetrieverOptions = {
  databaseUrl?: string;
  query?: ContextRetrieverQuery;
  vectorMode?: ContextRetrieverVectorMode;
  embeddingProvider?: AtlasEmbeddingProvider;
};

type RetrievalEnv = Record<string, string | undefined>;

let retrieverOverride: ContextRetriever | undefined;
let cachedPool:
  | {
      databaseUrl: string;
      query: ContextRetrieverQuery;
    }
  | undefined;

function currentEnv(): RetrievalEnv {
  return typeof process === "undefined" ? {} : process.env;
}

function vectorModeFromEnv(env: RetrievalEnv = currentEnv()): ContextRetrieverVectorMode {
  return env.ATLAS_VECTOR_RETRIEVAL_MODE?.trim().toLowerCase() === "pgvector" ? "pgvector" : "off";
}

function createDefaultPostgresQuery(databaseUrl?: string): ContextRetrieverQuery {
  return async (text, values = []) => {
    if (!databaseUrl) {
      throw new Error("DATABASE_URL is required for postgres retrieval");
    }

    if (cachedPool?.databaseUrl === databaseUrl) {
      return cachedPool.query(text, values);
    }

    const { Pool } = await import("pg");
    const pool = new Pool({ connectionString: databaseUrl });
    cachedPool = {
      databaseUrl,
      query: (queryText, queryValues = []) =>
        pool.query(queryText, queryValues) as Promise<ContextRetrieverQueryResult>
    };

    return cachedPool.query(text, values);
  };
}

function selectedScope(scope?: ContextRetrieverScope): ContextRetrieverScope {
  return {
    tenantId: scope?.tenantId ?? "demo",
    workspaceId: scope?.workspaceId ?? "default"
  };
}

function retrievalMethods(value: unknown, fallback: RetrievalMethod): RetrievalMethod[] {
  const values = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(",")
      : [];
  const methods = values
    .map((method) => String(method).trim())
    .filter((method): method is RetrievalMethod =>
      method === "exact" || method === "vector" || method === "graph"
    );

  return methods.length > 0 ? Array.from(new Set(methods)) : [fallback];
}

function rowNumber(value: unknown, fallback = 0): number {
  const numeric = typeof value === "number" ? value : Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function rowString(value: unknown, fallback = ""): string {
  return typeof value === "string" && value.trim() ? value : fallback;
}

function sourceFromRow(row: Record<string, unknown>, fallback: RetrievalMethod): MemorySource | undefined {
  const sourceId = rowString(row.source_id ?? row.sourceId);
  if (!sourceId) return undefined;

  return {
    sourceId,
    label: rowString(row.label, sourceId),
    reason: rowString(row.reason, `${fallback} retrieval match`),
    score: rowNumber(row.score),
    text: rowString(row.text),
    retrievalMethods: retrievalMethods(row.retrieval_methods ?? row.retrievalMethods, fallback)
  };
}

function addUniqueMethod(methods: RetrievalMethod[], method: RetrievalMethod): RetrievalMethod[] {
  return methods.includes(method) ? methods : methods.concat(method);
}

function addSource(entries: Map<string, MemorySource>, source: MemorySource) {
  const existing = entries.get(source.sourceId);
  if (!existing) {
    entries.set(source.sourceId, { ...source });
    return;
  }

  existing.score += source.score;
  source.retrievalMethods.forEach((method) => {
    existing.retrievalMethods = addUniqueMethod(existing.retrievalMethods, method);
  });
  if (source.reason && !existing.reason.includes(source.reason)) {
    existing.reason = `${existing.reason}; ${source.reason}`;
  }
  if (!existing.text && source.text) {
    existing.text = source.text;
  }
}

function traceFromSource(source: MemorySource): RetrievalTrace[] {
  return source.retrievalMethods.map((method) => ({
    method,
    sourceId: source.sourceId,
    score: source.score,
    reason: source.reason
  }));
}

export function createLocalContextRetriever(): ContextRetriever {
  return {
    kind: "local",
    async retrieve(input) {
      return retrieveHybridContext(input.query, input.project);
    }
  };
}

export function createPostgresContextRetriever(
  options: PostgresContextRetrieverOptions = {}
): ContextRetriever {
  const query = options.query ?? createDefaultPostgresQuery(options.databaseUrl ?? currentEnv().DATABASE_URL);
  const vectorMode = options.vectorMode ?? vectorModeFromEnv();
  const embeddingProvider = options.embeddingProvider ?? createHashEmbeddingProvider();

  return {
    kind: "postgres",
    async retrieve(input) {
      const scope = selectedScope(input.scope);
      const entries = new Map<string, MemorySource>();
      const trace: RetrievalTrace[] = [];
      const values = [scope.tenantId, scope.workspaceId, input.query, 6];

      const sourceResult = await query(
        `SELECT source_id, label, text, score, reason, retrieval_methods
         FROM atlas_source_index
         WHERE tenant_id = $1
           AND workspace_id = $2
           AND (
             search_text ILIKE '%' || $3 || '%'
             OR EXISTS (
               SELECT 1
               FROM unnest(regexp_split_to_array(regexp_replace($3, '[^[:alnum:]가-힣]+', ' ', 'g'), '\\s+')) AS query_token(token)
               WHERE char_length(query_token.token) > 1
                 AND search_text ILIKE '%' || query_token.token || '%'
             )
           )
         ORDER BY score DESC, updated_at DESC
         LIMIT $4`,
        values
      );

      sourceResult.rows.forEach((row) => {
        const source = sourceFromRow(row, "exact");
        if (!source) return;
        addSource(entries, source);
        trace.push(...traceFromSource(source));
      });

      const graphResult = await query(
        `SELECT source_id, label, text, score, reason, retrieval_methods
         FROM atlas_canon_edges
         WHERE tenant_id = $1
           AND workspace_id = $2
           AND (
             subject ILIKE '%' || $3 || '%'
             OR object ILIKE '%' || $3 || '%'
             OR predicate ILIKE '%' || $3 || '%'
             OR EXISTS (
               SELECT 1
               FROM unnest(regexp_split_to_array(regexp_replace($3, '[^[:alnum:]가-힣]+', ' ', 'g'), '\\s+')) AS query_token(token)
               WHERE char_length(query_token.token) > 1
                 AND CONCAT_WS(' ', subject, predicate, object, text, label) ILIKE '%' || query_token.token || '%'
             )
           )
         ORDER BY score DESC, updated_at DESC
         LIMIT $4`,
        values
      );

      graphResult.rows.forEach((row) => {
        const source = sourceFromRow(row, "graph");
        if (!source) return;
        addSource(entries, source);
        trace.push(...traceFromSource(source));
      });

      if (vectorMode === "pgvector") {
        const vectorLiteral = toPgVectorLiteral(await embedTextWithProvider(embeddingProvider, input.query));
        const vectorResult = await query(
          `SELECT
             source.source_id,
             source.label,
             source.text,
             GREATEST(0, 80 - ((source_vector.embedding <=> $3::vector) * 80)) AS score,
             'pgvector semantic match' AS reason,
             ARRAY['vector'] AS retrieval_methods
           FROM atlas_source_vectors source_vector
           JOIN atlas_source_index source
             ON source.tenant_id = source_vector.tenant_id
            AND source.workspace_id = source_vector.workspace_id
            AND source.source_id = source_vector.source_id
           WHERE source_vector.tenant_id = $1
             AND source_vector.workspace_id = $2
           ORDER BY source_vector.embedding <=> $3::vector ASC, source.updated_at DESC
           LIMIT $4`,
          [scope.tenantId, scope.workspaceId, vectorLiteral, 6]
        );

        vectorResult.rows.forEach((row) => {
          const source = sourceFromRow(row, "vector");
          if (!source) return;
          addSource(entries, source);
          trace.push(...traceFromSource(source));
        });
      }

      return {
        sources: Array.from(entries.values())
          .sort((left, right) => right.score - left.score)
          .slice(0, 6),
        trace
      };
    }
  };
}

export function resolveContextRetriever(input?: { env?: RetrievalEnv }): ContextRetriever {
  if (retrieverOverride) {
    return retrieverOverride;
  }

  const env = input?.env ?? currentEnv();
  return env.ATLAS_RETRIEVAL_MODE?.trim().toLowerCase() === "postgres"
    ? createPostgresContextRetriever({
        databaseUrl: env.DATABASE_URL,
        vectorMode: vectorModeFromEnv(env)
      })
    : createLocalContextRetriever();
}

export function setContextRetrieverForTests(retriever: ContextRetriever | undefined) {
  retrieverOverride = retriever;
}
