import { createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { NextResponse } from "next/server";

type AuthEnv = Record<string, string | undefined>;

export type AtlasAuthMode = "open" | "beta-token" | "signed-token" | "session";
export type AtlasProjectRole = "viewer" | "writer" | "owner";
export type AtlasWorkspaceAccessAction = "read" | "write" | "admin";

export type AtlasUserTokenPayload = {
  sub: string;
  exp?: number;
  memberships: Array<{
    tenantId: string;
    workspaceId: string;
    role: AtlasProjectRole;
  }>;
};

export type AtlasSessionTokenPayload = AtlasUserTokenPayload & {
  sid: string;
};

export type AtlasSessionSecret = {
  kid: string;
  secret: string;
};

export type AtlasSessionRevocationStore = {
  isSessionRevoked(sessionId: string): Promise<boolean>;
  revokeSession(sessionId: string, reason?: string): Promise<void>;
};

export type AtlasAuthQueryResult = {
  rows: Array<Record<string, unknown>>;
};

export type AtlasAuthQuery = (
  text: string,
  values?: unknown[]
) => Promise<AtlasAuthQueryResult>;

export type PostgresSessionRevocationStoreOptions = {
  databaseUrl?: string;
  query?: AtlasAuthQuery;
};

export type FileSessionRevocationStoreOptions = {
  path?: string;
};

type SessionRevocationEntry = {
  sessionId: string;
  reason: string;
  revokedAt: string;
};

export type AtlasAuthResult =
  | {
      ok: true;
      mode: AtlasAuthMode;
      actor: "local" | "beta-user" | "project-user" | "session-user";
      userId?: string;
      role?: AtlasProjectRole;
    }
  | {
      ok: false;
      mode: "beta-token" | "signed-token" | "session";
      status: 401 | 403 | 500;
      reason:
        | "missing beta access token"
        | "invalid beta access token"
        | "missing user token secret"
        | "missing user token"
        | "invalid user token"
        | "expired user token"
        | "missing session secret"
        | "missing session token"
        | "invalid session token"
        | "expired session token"
        | "revoked session"
        | "project membership required"
        | "insufficient project role";
    };

export type AtlasSessionRevocationResult =
  | {
      ok: true;
      sessionId: string;
      userId: string;
    }
  | {
      ok: false;
      status: 401 | 500;
      reason:
        | "missing session secret"
        | "missing session token"
        | "invalid session token"
        | "expired session token";
    };

let sessionRevocationStoreOverride: AtlasSessionRevocationStore | undefined;
let cachedAuthPool:
  | {
      databaseUrl: string;
      query: AtlasAuthQuery;
    }
  | undefined;

function currentEnv(): AuthEnv {
  return typeof process === "undefined" ? {} : process.env;
}

export const ATLAS_BETA_SESSION_COOKIE = "atlas_beta_session";

function cookieValue(request: Request, name: string) {
  const cookie = request.headers.get("cookie") ?? "";
  const match = cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  if (!match) return undefined;
  try {
    return decodeURIComponent(match.slice(name.length + 1));
  } catch {
    return match.slice(name.length + 1);
  }
}

function configuredToken(env: AuthEnv) {
  const token = env.ATLAS_BETA_ACCESS_TOKEN?.trim();
  return token || undefined;
}

function providedToken(request: Request) {
  const cookieToken = cookieValue(request, ATLAS_BETA_SESSION_COOKIE)?.trim();
  if (cookieToken) return cookieToken;
  const authorization = request.headers.get("authorization")?.trim();
  const bearer = authorization?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  return bearer || request.headers.get("x-atlas-beta-key")?.trim() || undefined;
}

export function buildBetaSessionCookie(token: string, env: AuthEnv = currentEnv()) {
  const secure = env.NODE_ENV === "production" || env.ATLAS_COOKIE_SECURE === "1";
  const sameSite = env.ATLAS_BETA_COOKIE_SAMESITE === "strict" ? "Strict" : "Lax";
  const parts = [
    `${ATLAS_BETA_SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    `SameSite=${sameSite}`,
    "Max-Age=2592000",
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function clearBetaSessionCookie() {
  return `${ATLAS_BETA_SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

function providedUserToken(request: Request) {
  return request.headers.get("x-atlas-user-token")?.trim() || undefined;
}

function providedSessionToken(request: Request) {
  const headerToken = request.headers.get("x-atlas-session")?.trim();
  if (headerToken) {
    return headerToken;
  }

  const cookie = request.headers.get("cookie") ?? "";
  return cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("atlas_session="))
    ?.slice("atlas_session=".length) || undefined;
}

function projectAccessMode(env: AuthEnv) {
  const mode = env.ATLAS_PROJECT_ACCESS_MODE?.trim().toLowerCase();
  if (mode === "signed-token" || mode === "session") {
    return mode;
  }

  return "open";
}

function base64UrlEncode(value: string | Buffer) {
  return Buffer.from(value).toString("base64url");
}

function base64UrlJson(value: unknown) {
  return base64UrlEncode(JSON.stringify(value));
}

function hmacSignature(payloadPart: string, secret: string) {
  return createHmac("sha256", secret).update(payloadPart).digest("base64url");
}

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function parseAtlasUserToken(token: string, secret: string): AtlasUserTokenPayload | undefined {
  const [payloadPart, signaturePart] = token.split(".");
  if (!payloadPart || !signaturePart) {
    return undefined;
  }

  const expectedSignature = hmacSignature(payloadPart, secret);
  if (!safeEqual(signaturePart, expectedSignature)) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8")) as Partial<AtlasUserTokenPayload>;
    if (typeof parsed.sub !== "string" || !Array.isArray(parsed.memberships)) {
      return undefined;
    }

    const memberships = parsed.memberships.filter((membership) => (
      membership &&
      typeof membership.tenantId === "string" &&
      typeof membership.workspaceId === "string" &&
      (membership.role === "viewer" || membership.role === "writer" || membership.role === "owner")
    ));

    return {
      sub: parsed.sub,
      exp: typeof parsed.exp === "number" ? parsed.exp : undefined,
      memberships
    };
  } catch {
    return undefined;
  }
}

function parseSessionSecrets(value: string | AtlasSessionSecret[]): AtlasSessionSecret[] {
  if (Array.isArray(value)) {
    return value.filter((entry) => entry.kid.trim() && entry.secret.trim());
  }

  return value
    .split(",")
    .map((entry) => {
      const separator = entry.indexOf(":");
      if (separator <= 0) return undefined;

      const kid = entry.slice(0, separator).trim();
      const secret = entry.slice(separator + 1).trim();
      return kid && secret ? { kid, secret } : undefined;
    })
    .filter((entry): entry is AtlasSessionSecret => Boolean(entry));
}

function parseAtlasSessionToken(
  token: string,
  secrets: AtlasSessionSecret[]
): AtlasSessionTokenPayload | undefined {
  const [kidPart, payloadPart, signaturePart] = token.split(".");
  if (!kidPart || !payloadPart || !signaturePart) {
    return undefined;
  }

  const selected = secrets.find((candidate) => candidate.kid === kidPart);
  if (!selected) {
    return undefined;
  }

  const expectedSignature = hmacSignature(`${kidPart}.${payloadPart}`, selected.secret);
  if (!safeEqual(signaturePart, expectedSignature)) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payloadPart, "base64url").toString("utf8")) as Partial<AtlasSessionTokenPayload>;
    if (typeof parsed.sid !== "string" || typeof parsed.sub !== "string" || !Array.isArray(parsed.memberships)) {
      return undefined;
    }

    const memberships = parsed.memberships.filter((membership) => (
      membership &&
      typeof membership.tenantId === "string" &&
      typeof membership.workspaceId === "string" &&
      (membership.role === "viewer" || membership.role === "writer" || membership.role === "owner")
    ));

    return {
      sid: parsed.sid,
      sub: parsed.sub,
      exp: typeof parsed.exp === "number" ? parsed.exp : undefined,
      memberships
    };
  } catch {
    return undefined;
  }
}

function defaultSessionRevocationPath() {
  return join(process.cwd(), "data", "session-revocations.json");
}

function staticRevokedSessionIds(env: AuthEnv) {
  return (env.ATLAS_REVOKED_SESSION_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

async function readSessionRevocationFile(path: string): Promise<SessionRevocationEntry[]> {
  try {
    const raw = await readFile(path, "utf8");
    const parsed = JSON.parse(raw) as { revocations?: SessionRevocationEntry[] };
    return Array.isArray(parsed.revocations)
      ? parsed.revocations.filter((entry) => typeof entry.sessionId === "string" && entry.sessionId.trim())
      : [];
  } catch (error) {
    if (typeof error === "object" && error && "code" in error && error.code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

async function writeSessionRevocationFile(path: string, revocations: SessionRevocationEntry[]) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(
    path,
    JSON.stringify(
      {
        revocations: revocations.toSorted((left, right) => left.sessionId.localeCompare(right.sessionId))
      },
      null,
      2
    ),
    "utf8"
  );
}

export function createFileSessionRevocationStore(
  options: FileSessionRevocationStoreOptions = {}
): AtlasSessionRevocationStore {
  const path = options.path ?? defaultSessionRevocationPath();

  return {
    async isSessionRevoked(sessionId) {
      const revocations = await readSessionRevocationFile(path);
      return revocations.some((entry) => entry.sessionId === sessionId);
    },
    async revokeSession(sessionId, reason = "revoked") {
      const normalizedSessionId = sessionId.trim();
      if (!normalizedSessionId) return;

      const revocations = await readSessionRevocationFile(path);
      const next = revocations.filter((entry) => entry.sessionId !== normalizedSessionId);
      next.push({
        sessionId: normalizedSessionId,
        reason,
        revokedAt: new Date().toISOString()
      });
      await writeSessionRevocationFile(path, next);
    }
  };
}

function localSessionRevocationStore(env: AuthEnv): AtlasSessionRevocationStore {
  const fileStore = createFileSessionRevocationStore({
    path: env.ATLAS_SESSION_REVOCATION_PATH
  });

  return {
    async isSessionRevoked(sessionId) {
      return staticRevokedSessionIds(env).includes(sessionId) || await fileStore.isSessionRevoked(sessionId);
    },
    revokeSession: (sessionId, reason) => fileStore.revokeSession(sessionId, reason)
  };
}

function createDefaultPostgresAuthQuery(databaseUrl: string): AtlasAuthQuery {
  if (cachedAuthPool?.databaseUrl === databaseUrl) {
    return cachedAuthPool.query;
  }

  const query: AtlasAuthQuery = async (text, values = []) => {
    const { Pool } = await import("pg");
    const pool = new Pool({ connectionString: databaseUrl });
    cachedAuthPool = {
      databaseUrl,
      query: (queryText, queryValues = []) =>
        pool.query(queryText, queryValues) as Promise<AtlasAuthQueryResult>
    };
    return cachedAuthPool.query(text, values);
  };

  cachedAuthPool = {
    databaseUrl,
    query
  };
  return query;
}

export function createPostgresSessionRevocationStore(
  options: PostgresSessionRevocationStoreOptions = {}
): AtlasSessionRevocationStore {
  const databaseUrl = options.databaseUrl ?? currentEnv().DATABASE_URL;
  const query = options.query ?? createDefaultPostgresAuthQuery(databaseUrl ?? "");

  return {
    async isSessionRevoked(sessionId) {
      const result = await query(
        `SELECT session_id
         FROM atlas_session_revocations
         WHERE session_id = $1
         LIMIT 1`,
        [sessionId]
      );

      return result.rows.length > 0;
    },
    async revokeSession(sessionId, reason = "revoked") {
      await query(
        `INSERT INTO atlas_session_revocations (session_id, reason, revoked_at)
         VALUES ($1, $2, NOW())
         ON CONFLICT (session_id)
         DO UPDATE SET reason = EXCLUDED.reason, revoked_at = NOW()`,
        [sessionId, reason]
      );
    }
  };
}

function resolveSessionRevocationStore(env: AuthEnv): AtlasSessionRevocationStore {
  if (sessionRevocationStoreOverride) {
    return sessionRevocationStoreOverride;
  }

  return env.DATABASE_URL?.trim()
    ? createPostgresSessionRevocationStore({ databaseUrl: env.DATABASE_URL })
    : localSessionRevocationStore(env);
}

function roleAllows(role: AtlasProjectRole, action: AtlasWorkspaceAccessAction) {
  if (action === "read") {
    return role === "viewer" || role === "writer" || role === "owner";
  }

  if (action === "admin") {
    return role === "owner";
  }

  return role === "writer" || role === "owner";
}

export function atlasAuthMode(env: AuthEnv = currentEnv()): AtlasAuthMode {
  const projectMode = projectAccessMode(env);
  if (projectMode === "signed-token" || projectMode === "session") {
    return projectMode;
  }

  return configuredToken(env) ? "beta-token" : "open";
}

export function authorizeAtlasRequest(
  request: Request,
  env: AuthEnv = currentEnv()
): AtlasAuthResult {
  const requiredToken = configuredToken(env);
  if (!requiredToken) {
    return {
      ok: true,
      mode: "open",
      actor: "local"
    };
  }

  const token = providedToken(request);
  if (!token) {
    return {
      ok: false,
      mode: "beta-token",
      status: 401,
      reason: "missing beta access token"
    };
  }

  if (token !== requiredToken) {
    return {
      ok: false,
      mode: "beta-token",
      status: 401,
      reason: "invalid beta access token"
    };
  }

  return {
    ok: true,
    mode: "beta-token",
    actor: "beta-user"
  };
}

export function unauthorizedAtlasResponse(auth: Extract<AtlasAuthResult, { ok: false }>) {
  return NextResponse.json(
    {
      error: "unauthorized",
      reason: auth.reason,
      mode: auth.mode
    },
    {
      status: auth.status,
      headers: {
        "WWW-Authenticate": 'Bearer realm="Atlas beta"'
      }
    }
  );
}

export function guardAtlasRequest(request: Request) {
  const auth = authorizeAtlasRequest(request);
  return auth.ok ? null : unauthorizedAtlasResponse(auth);
}

export function signAtlasUserToken(payload: AtlasUserTokenPayload, secret: string) {
  const payloadPart = base64UrlJson(payload);
  return `${payloadPart}.${hmacSignature(payloadPart, secret)}`;
}

export function signAtlasSessionToken(payload: AtlasSessionTokenPayload, secretsInput: string | AtlasSessionSecret[]) {
  const secrets = parseSessionSecrets(secretsInput);
  const selected = secrets[0];
  if (!selected) {
    throw new Error("session secret required");
  }

  const payloadPart = base64UrlJson(payload);
  const signedPart = `${selected.kid}.${payloadPart}`;
  return `${signedPart}.${hmacSignature(signedPart, selected.secret)}`;
}

export async function revokeAtlasSessionRequest(
  request: Request,
  env: AuthEnv = currentEnv(),
  reason = "logout"
): Promise<AtlasSessionRevocationResult> {
  const secrets = parseSessionSecrets(env.ATLAS_SESSION_SECRETS ?? "");
  if (secrets.length === 0) {
    return {
      ok: false,
      status: 500,
      reason: "missing session secret"
    };
  }

  const token = providedSessionToken(request);
  if (!token) {
    return {
      ok: false,
      status: 401,
      reason: "missing session token"
    };
  }

  const payload = parseAtlasSessionToken(token, secrets);
  if (!payload) {
    return {
      ok: false,
      status: 401,
      reason: "invalid session token"
    };
  }

  if (payload.exp !== undefined && payload.exp <= Math.floor(Date.now() / 1000)) {
    return {
      ok: false,
      status: 401,
      reason: "expired session token"
    };
  }

  await resolveSessionRevocationStore(env).revokeSession(payload.sid, reason);
  return {
    ok: true,
    sessionId: payload.sid,
    userId: payload.sub
  };
}

export async function authenticateAtlasSessionRequest(
  request: Request,
  env: AuthEnv = currentEnv()
): Promise<AtlasAuthResult> {
  const secrets = parseSessionSecrets(env.ATLAS_SESSION_SECRETS ?? "");
  if (secrets.length === 0) {
    return { ok: false, mode: "session", status: 500, reason: "missing session secret" };
  }
  const token = providedSessionToken(request);
  if (!token) {
    return { ok: false, mode: "session", status: 401, reason: "missing session token" };
  }
  const payload = parseAtlasSessionToken(token, secrets);
  if (!payload) {
    return { ok: false, mode: "session", status: 401, reason: "invalid session token" };
  }
  if (payload.exp !== undefined && payload.exp <= Math.floor(Date.now() / 1000)) {
    return { ok: false, mode: "session", status: 401, reason: "expired session token" };
  }
  if (await resolveSessionRevocationStore(env).isSessionRevoked(payload.sid)) {
    return { ok: false, mode: "session", status: 401, reason: "revoked session" };
  }
  return { ok: true, mode: "session", actor: "session-user", userId: payload.sub };
}

function findWorkspaceMembership(
  payload: AtlasUserTokenPayload,
  workspace: { tenantId: string; workspaceId: string }
) {
  return payload.memberships.find((candidate) => (
    candidate.tenantId === workspace.tenantId && candidate.workspaceId === workspace.workspaceId
  ));
}

function authorizeMembership(input: {
  mode: "signed-token" | "session";
  actor: "project-user" | "session-user";
  payload: AtlasUserTokenPayload;
  workspace: { tenantId: string; workspaceId: string };
  action: AtlasWorkspaceAccessAction;
}): AtlasAuthResult {
  const membership = findWorkspaceMembership(input.payload, input.workspace);
  if (!membership) {
    return {
      ok: false,
      mode: input.mode,
      status: 403,
      reason: "project membership required"
    };
  }

  if (!roleAllows(membership.role, input.action)) {
    return {
      ok: false,
      mode: input.mode,
      status: 403,
      reason: "insufficient project role"
    };
  }

  return {
    ok: true,
    mode: input.mode,
    actor: input.actor,
    userId: input.payload.sub,
    role: membership.role
  };
}

export async function authorizeAtlasWorkspaceRequest(
  request: Request,
  workspace: { tenantId: string; workspaceId: string },
  action: AtlasWorkspaceAccessAction,
  env: AuthEnv = currentEnv()
): Promise<AtlasAuthResult> {
  const betaAuth = authorizeAtlasRequest(request, env);
  if (!betaAuth.ok) {
    return betaAuth;
  }

  const accessMode = projectAccessMode(env);
  if (accessMode === "open") {
    return betaAuth;
  }

  if (accessMode === "session") {
    const secrets = parseSessionSecrets(env.ATLAS_SESSION_SECRETS ?? "");
    if (secrets.length === 0) {
      return {
        ok: false,
        mode: "session",
        status: 500,
        reason: "missing session secret"
      };
    }

    const token = providedSessionToken(request);
    if (!token) {
      return {
        ok: false,
        mode: "session",
        status: 401,
        reason: "missing session token"
      };
    }

    const payload = parseAtlasSessionToken(token, secrets);
    if (!payload) {
      return {
        ok: false,
        mode: "session",
        status: 401,
        reason: "invalid session token"
      };
    }

    if (payload.exp !== undefined && payload.exp <= Math.floor(Date.now() / 1000)) {
      return {
        ok: false,
        mode: "session",
        status: 401,
        reason: "expired session token"
      };
    }

    if (await resolveSessionRevocationStore(env).isSessionRevoked(payload.sid)) {
      return {
        ok: false,
        mode: "session",
        status: 401,
        reason: "revoked session"
      };
    }

    return authorizeMembership({
      mode: "session",
      actor: "session-user",
      payload,
      workspace,
      action
    });
  }

  const secret = env.ATLAS_USER_TOKEN_SECRET?.trim();
  if (!secret) {
    return {
      ok: false,
      mode: "signed-token",
      status: 500,
      reason: "missing user token secret"
    };
  }

  const token = providedUserToken(request);
  if (!token) {
    return {
      ok: false,
      mode: "signed-token",
      status: 401,
      reason: "missing user token"
    };
  }

  const payload = parseAtlasUserToken(token, secret);
  if (!payload) {
    return {
      ok: false,
      mode: "signed-token",
      status: 401,
      reason: "invalid user token"
    };
  }

  if (payload.exp !== undefined && payload.exp <= Math.floor(Date.now() / 1000)) {
    return {
      ok: false,
      mode: "signed-token",
      status: 401,
      reason: "expired user token"
    };
  }

  return authorizeMembership({
    mode: "signed-token",
    actor: "project-user",
    payload,
    workspace,
    action
  });
}

export async function guardAtlasWorkspaceRequest(
  request: Request,
  workspace: { tenantId: string; workspaceId: string },
  action: AtlasWorkspaceAccessAction
) {
  const auth = await authorizeAtlasWorkspaceRequest(request, workspace, action);
  return auth.ok ? null : unauthorizedAtlasResponse(auth);
}

export function setAtlasSessionRevocationStoreForTests(store: AtlasSessionRevocationStore | undefined) {
  sessionRevocationStoreOverride = store;
}
