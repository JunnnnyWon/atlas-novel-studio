export const atlasBetaTokenStorageKey = "atlas-service-beta-token-v1";
export const atlasTenantStorageKey = "atlas-service-tenant-v1";
export const atlasWorkspaceStorageKey = "atlas-service-workspace-id-v1";

export type AtlasWorkspaceScope = {
  tenantId?: string | null;
  workspaceId?: string | null;
};

export function normalizeAtlasBetaToken(value: string | null | undefined) {
  return value?.trim() ?? "";
}

export function normalizeAtlasWorkspaceScope(scope: AtlasWorkspaceScope = {}) {
  return {
    tenantId: scope.tenantId?.trim() ?? "",
    workspaceId: scope.workspaceId?.trim() ?? ""
  };
}

export function buildAtlasClientHeaders(
  betaToken: string | null | undefined,
  scope?: AtlasWorkspaceScope
) {
  const headers = new Headers();
  const token = normalizeAtlasBetaToken(betaToken);
  const normalizedScope = normalizeAtlasWorkspaceScope(scope);

  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  if (normalizedScope.tenantId) {
    headers.set("X-Atlas-Tenant", normalizedScope.tenantId);
  }

  if (normalizedScope.workspaceId) {
    headers.set("X-Atlas-Workspace", normalizedScope.workspaceId);
  }

  return headers;
}

export function withAtlasClientAuth(
  init: RequestInit = {},
  betaToken?: string | null,
  scope?: AtlasWorkspaceScope
): RequestInit {
  const headers = new Headers(init.headers);
  const token = normalizeAtlasBetaToken(betaToken);
  const normalizedScope = normalizeAtlasWorkspaceScope(scope);

  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  if (normalizedScope.tenantId) {
    headers.set("X-Atlas-Tenant", normalizedScope.tenantId);
  }

  if (normalizedScope.workspaceId) {
    headers.set("X-Atlas-Workspace", normalizedScope.workspaceId);
  }

  return {
    ...init,
    headers
  };
}
