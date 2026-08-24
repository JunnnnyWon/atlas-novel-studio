import { rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

export type AtlasWorkspaceDeleteScope = {
  tenantId: string;
  workspaceId: string;
};

export type AtlasWorkspaceDeleteInput = {
  scope: AtlasWorkspaceDeleteScope;
  workspacePath: string;
  auditPath: string;
  usagePath: string;
};

export type AtlasWorkspaceDeleteResult = {
  workspaceDeleted: boolean;
  auditDeleted: boolean;
  usageDeleted: boolean;
  sourceIndexDeleted: boolean;
  canonEdgesDeleted: boolean;
  sourceVectorsDeleted: boolean;
  sourceAssetsDeleted: boolean;
};

export type AtlasWorkspaceDeletion = {
  kind: "file" | "postgres";
  deleteWorkspace(input: AtlasWorkspaceDeleteInput): Promise<AtlasWorkspaceDeleteResult>;
};

export type AtlasWorkspaceDeleteQueryResult = {
  rows: Array<Record<string, unknown>>;
  rowCount?: number | null;
};

export type AtlasWorkspaceDeleteQuery = (
  text: string,
  values?: unknown[]
) => Promise<AtlasWorkspaceDeleteQueryResult>;

type DeleteEnv = Record<string, string | undefined>;

let cachedDeletePool:
  | {
      databaseUrl: string;
      query: AtlasWorkspaceDeleteQuery;
    }
  | undefined;

function currentEnv(): DeleteEnv {
  return typeof process === "undefined" ? {} : process.env;
}

function defaultSourceAssetRoot() {
  return join(process.cwd(), "data", "source-assets");
}

async function exists(path: string) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

async function removePath(path: string) {
  const hadPath = await exists(path);
  await rm(path, { recursive: true, force: true });
  return hadPath;
}

function workspaceSourceAssetPath(root: string, scope: AtlasWorkspaceDeleteScope) {
  return join(
    resolve(root),
    "tenants",
    scope.tenantId,
    "workspaces",
    scope.workspaceId
  );
}

export function createFileAtlasWorkspaceDeletion(options: { sourceAssetRoot?: string } = {}): AtlasWorkspaceDeletion {
  const sourceAssetRoot = options.sourceAssetRoot ?? currentEnv().ATLAS_OBJECT_STORAGE_ROOT ?? defaultSourceAssetRoot();

  return {
    kind: "file",
    async deleteWorkspace(input) {
      const sourceAssetPath = workspaceSourceAssetPath(sourceAssetRoot, input.scope);
      return {
        workspaceDeleted: await removePath(input.workspacePath),
        auditDeleted: await removePath(input.auditPath),
        usageDeleted: await removePath(input.usagePath),
        sourceIndexDeleted: false,
        canonEdgesDeleted: false,
        sourceVectorsDeleted: false,
        sourceAssetsDeleted: await removePath(sourceAssetPath)
      };
    }
  };
}

function createDefaultPostgresDeleteQuery(databaseUrl: string): AtlasWorkspaceDeleteQuery {
  if (cachedDeletePool?.databaseUrl === databaseUrl) {
    return cachedDeletePool.query;
  }

  const query: AtlasWorkspaceDeleteQuery = async (text, values = []) => {
    const { Pool } = await import("pg");
    const pool = new Pool({ connectionString: databaseUrl });
    cachedDeletePool = {
      databaseUrl,
      query: (queryText, queryValues = []) =>
        pool.query(queryText, queryValues) as Promise<AtlasWorkspaceDeleteQueryResult>
    };
    return cachedDeletePool.query(text, values);
  };

  cachedDeletePool = {
    databaseUrl,
    query
  };
  return query;
}

export function createPostgresAtlasWorkspaceDeletion(options: {
  databaseUrl?: string;
  query?: AtlasWorkspaceDeleteQuery;
} = {}): AtlasWorkspaceDeletion {
  const databaseUrl = options.databaseUrl ?? currentEnv().DATABASE_URL;
  const query = options.query ?? createDefaultPostgresDeleteQuery(databaseUrl ?? "");

  async function deleteRows(text: string, scope: AtlasWorkspaceDeleteScope) {
    const result = await query(text, [scope.tenantId, scope.workspaceId]);
    return (result.rowCount ?? 0) > 0;
  }

  return {
    kind: "postgres",
    async deleteWorkspace(input) {
      return {
        sourceVectorsDeleted: await deleteRows(
          `DELETE FROM atlas_source_vectors WHERE tenant_id = $1 AND workspace_id = $2`,
          input.scope
        ),
        canonEdgesDeleted: await deleteRows(
          `DELETE FROM atlas_canon_edges WHERE tenant_id = $1 AND workspace_id = $2`,
          input.scope
        ),
        sourceIndexDeleted: await deleteRows(
          `DELETE FROM atlas_source_index WHERE tenant_id = $1 AND workspace_id = $2`,
          input.scope
        ),
        usageDeleted: await deleteRows(
          `DELETE FROM atlas_usage_events WHERE tenant_id = $1 AND workspace_id = $2`,
          input.scope
        ),
        auditDeleted: await deleteRows(
          `DELETE FROM atlas_audit_events WHERE tenant_id = $1 AND workspace_id = $2`,
          input.scope
        ),
        workspaceDeleted: await deleteRows(
          `DELETE FROM atlas_workspaces WHERE tenant_id = $1 AND workspace_id = $2`,
          input.scope
        ),
        sourceAssetsDeleted: false
      };
    }
  };
}

export function resolveAtlasWorkspaceDeletion(input?: { env?: DeleteEnv }): AtlasWorkspaceDeletion {
  const env = input?.env ?? currentEnv();
  return env.DATABASE_URL?.trim()
    ? createPostgresAtlasWorkspaceDeletion({ databaseUrl: env.DATABASE_URL })
    : createFileAtlasWorkspaceDeletion({ sourceAssetRoot: env.ATLAS_OBJECT_STORAGE_ROOT });
}
