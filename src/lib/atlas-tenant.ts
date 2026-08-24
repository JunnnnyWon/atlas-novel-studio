import { join, relative, resolve } from "node:path";

export type TenantWorkspace = {
  tenantId: string;
  workspaceId: string;
  workspacePath: string;
  auditPath: string;
  usagePath: string;
  ingestionPath: string;
};

export type TenantWorkspaceOptions = {
  root?: string;
  tenantId?: string;
  workspaceId?: string;
  explicitWorkspacePath?: string;
};

function defaultWorkspaceRoot() {
  return process.env.ATLAS_WORKSPACE_ROOT ?? join(process.cwd(), "data");
}

export function sanitizeStorageId(value: string | undefined, fallback: string) {
  const normalized = (value ?? "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-")
    .slice(0, 64);

  return normalized || fallback;
}

function assertUnderRoot(root: string, path: string) {
  const resolvedRoot = resolve(root);
  const resolvedPath = resolve(path);
  const rel = relative(resolvedRoot, resolvedPath);

  if (rel === ".." || rel.startsWith("../") || rel.startsWith("..\\")) {
    throw new Error(`Resolved workspace path escaped root: ${resolvedPath}`);
  }
}

export function resolveTenantWorkspace(options: TenantWorkspaceOptions = {}): TenantWorkspace {
  const root = options.root ?? defaultWorkspaceRoot();
  const tenantId = sanitizeStorageId(options.tenantId, "demo");
  const workspaceId = sanitizeStorageId(options.workspaceId, "default");
  const workspacePath = join(root, "tenants", tenantId, "workspaces", `${workspaceId}.json`);
  const auditPath = join(root, "tenants", tenantId, "audit", `${workspaceId}.jsonl`);
  const usagePath = join(root, "tenants", tenantId, "usage", `${workspaceId}.jsonl`);
  const ingestionPath = join(root, "tenants", tenantId, "ingestion", `${workspaceId}.json`);

  assertUnderRoot(root, workspacePath);
  assertUnderRoot(root, auditPath);
  assertUnderRoot(root, usagePath);
  assertUnderRoot(root, ingestionPath);

  return {
    tenantId,
    workspaceId,
    workspacePath,
    auditPath,
    usagePath,
    ingestionPath
  };
}

function requestHeader(request: Request | undefined, key: string) {
  return request?.headers.get(key) ?? undefined;
}

export function tenantWorkspaceFromRequest(
  request?: Request,
  options: TenantWorkspaceOptions = {}
): TenantWorkspace {
  const tenantHeader = requestHeader(request, "x-atlas-tenant");
  const workspaceHeader = requestHeader(request, "x-atlas-workspace");
  const hasTenantScope = Boolean(tenantHeader || workspaceHeader);
  const resolved = resolveTenantWorkspace({
    root: options.root,
    tenantId: tenantHeader ?? options.tenantId,
    workspaceId: workspaceHeader ?? options.workspaceId
  });

  if (!hasTenantScope && options.explicitWorkspacePath) {
    return {
      ...resolved,
      workspacePath: options.explicitWorkspacePath
    };
  }

  return resolved;
}
