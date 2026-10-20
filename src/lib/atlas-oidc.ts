import { randomBytes, randomUUID } from "node:crypto";
import { signAtlasSessionToken, type AtlasProjectRole, type AtlasSessionTokenPayload } from "./atlas-auth";
import { resolveMembershipStore, type MembershipStore, type ProjectMembership } from "./atlas-memberships";
import { acceptPendingAtlas2Invitations, ensureAtlas2User } from "./atlas2/store";
import { recordOpsEvent } from "./atlas-ops-events";
import { trackServerEvent } from "./atlas-analytics";

export type OidcEnv = Record<string, string | undefined>;

export type OidcFetcher = (input: string, init?: RequestInit) => Promise<Response>;

export type OidcCallbackResult =
  | {
      ok: true;
      sessionToken: string;
      setCookie: string;
      clearCookies: string[];
      redirectTo: string;
      payload: AtlasSessionTokenPayload;
    }
  | {
      ok: false;
      status: 400 | 403 | 500 | 504;
      reason:
        | "missing oidc configuration"
        | "missing oidc code"
        | "invalid oidc state"
        | "oidc token exchange failed"
        | "oidc userinfo failed"
        | "oidc provider timeout"
        | "email domain not allowed"
        | "missing session secret";
    };

export type OidcAuthorizationInput = {
  env: OidcEnv;
  state: string;
  nonce: string;
};

export type OidcCallbackInput = {
  request: Request;
  env: OidcEnv;
  fetcher?: OidcFetcher;
  now?: () => number;
  sessionId?: () => string;
  membershipStore?: MembershipStore;
};

type OidcConfig = {
  authorizationEndpoint: string;
  tokenEndpoint: string;
  userInfoEndpoint: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  scope: string;
  tenantId: string;
  workspaceId: string;
  role: AtlasProjectRole;
  allowedEmailDomains: string[];
  sessionSecrets: string;
  sessionTtlSeconds: number;
  requestTimeoutMs: number;
  postLoginRedirect: string;
};

type OidcUserInfo = {
  sub?: unknown;
  email?: unknown;
  email_verified?: unknown;
  name?: unknown;
  picture?: unknown;
};

const defaultOidcRequestTimeoutMs = 10_000;

class OidcProviderTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`OIDC provider timed out after ${timeoutMs}ms`);
  }
}

function envValue(env: OidcEnv, key: string) {
  return env[key]?.trim() || undefined;
}

function parseRole(value: string | undefined): AtlasProjectRole {
  return value === "viewer" || value === "writer" || value === "owner" ? value : "viewer";
}

function parsePositiveInteger(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function parseConfig(env: OidcEnv): OidcConfig | undefined {
  const authorizationEndpoint = envValue(env, "ATLAS_OIDC_AUTHORIZATION_ENDPOINT");
  const tokenEndpoint = envValue(env, "ATLAS_OIDC_TOKEN_ENDPOINT");
  const userInfoEndpoint = envValue(env, "ATLAS_OIDC_USERINFO_ENDPOINT");
  const clientId = envValue(env, "ATLAS_OIDC_CLIENT_ID");
  const clientSecret = envValue(env, "ATLAS_OIDC_CLIENT_SECRET");
  const redirectUri = envValue(env, "ATLAS_OIDC_REDIRECT_URI");
  const tenantId = envValue(env, "ATLAS_OIDC_DEFAULT_TENANT");
  const workspaceId = envValue(env, "ATLAS_OIDC_DEFAULT_WORKSPACE");
  const sessionSecrets = envValue(env, "ATLAS_SESSION_SECRETS");

  if (
    !authorizationEndpoint ||
    !tokenEndpoint ||
    !userInfoEndpoint ||
    !clientId ||
    !clientSecret ||
    !redirectUri ||
    !tenantId ||
    !workspaceId ||
    !sessionSecrets
  ) {
    return undefined;
  }

  return {
    authorizationEndpoint,
    tokenEndpoint,
    userInfoEndpoint,
    clientId,
    clientSecret,
    redirectUri,
    scope: envValue(env, "ATLAS_OIDC_SCOPE") ?? "openid email profile",
    tenantId,
    workspaceId,
    role: parseRole(envValue(env, "ATLAS_OIDC_DEFAULT_ROLE")),
    allowedEmailDomains: (env.ATLAS_OIDC_ALLOWED_EMAIL_DOMAIN ?? "")
      .split(",")
      .map((domain) => domain.trim().toLowerCase())
      .filter(Boolean),
    sessionSecrets,
    sessionTtlSeconds: parsePositiveInteger(env.ATLAS_SESSION_TTL_SECONDS, 60 * 60 * 24 * 7),
    requestTimeoutMs: parsePositiveInteger(env.ATLAS_OIDC_REQUEST_TIMEOUT_MS, defaultOidcRequestTimeoutMs),
    postLoginRedirect: envValue(env, "ATLAS_OIDC_POST_LOGIN_REDIRECT") ?? "/"
  };
}

function cookieValue(request: Request, name: string) {
  return (request.headers.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

function secureCookieSuffix(env: OidcEnv) {
  return env.NODE_ENV === "production" || envValue(env, "ATLAS_DEPLOYMENT_MODE") === "production" ? "; Secure" : "";
}

export function randomOidcValue() {
  return randomBytes(18).toString("base64url");
}

export function buildOidcStateCookie(state: string, env: OidcEnv = {}) {
  return `atlas_oidc_state=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secureCookieSuffix(env)}`;
}

export function buildOidcNonceCookie(nonce: string, env: OidcEnv = {}) {
  return `atlas_oidc_nonce=${nonce}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secureCookieSuffix(env)}`;
}

/** Same-origin path to return to after login. Anything else falls back to the default redirect. */
export function safeReturnPath(value: string | null | undefined): string | null {
  if (!value) return null;
  const decoded = (() => { try { return decodeURIComponent(value); } catch { return ""; } })();
  if (!/^\/[A-Za-z0-9/_\-?=&.%]*$/.test(decoded) || decoded.startsWith("//") || decoded.includes("\\")) return null;
  return decoded.length <= 200 ? decoded : null;
}

export function buildOidcReturnCookie(path: string, env: OidcEnv = {}) {
  return `atlas_oidc_next=${encodeURIComponent(path)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secureCookieSuffix(env)}`;
}

export function readOidcReturnPath(request: Request) {
  return safeReturnPath(cookieValue(request, "atlas_oidc_next"));
}

export function buildOidcClearCookie(name: string, env: OidcEnv = {}) {
  return `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureCookieSuffix(env)}`;
}

export function buildAtlasSessionCookie(token: string, maxAgeSeconds: number, env: OidcEnv = {}) {
  return `atlas_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secureCookieSuffix(env)}`;
}

export function buildOidcAuthorizationUrl(input: OidcAuthorizationInput): URL {
  const config = parseConfig(input.env);
  if (!config) {
    throw new Error("missing oidc configuration");
  }

  const url = new URL(config.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("scope", config.scope);
  url.searchParams.set("state", input.state);
  url.searchParams.set("nonce", input.nonce);
  return url;
}

function emailDomain(email: string) {
  const at = email.lastIndexOf("@");
  return at >= 0 ? email.slice(at + 1).toLowerCase() : "";
}

function domainAllowed(email: string, allowedDomains: string[]) {
  return allowedDomains.length === 0 || allowedDomains.includes(emailDomain(email));
}

function membershipClaims(memberships: ProjectMembership[]) {
  return memberships.map((membership) => ({
    tenantId: membership.tenantId,
    workspaceId: membership.workspaceId,
    role: membership.role
  }));
}

function bootstrapOwnerEmails(env: OidcEnv) {
  return (env.ATLAS_OIDC_BOOTSTRAP_OWNER_EMAILS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

function defaultMembershipClaim(input: {
  config: OidcConfig;
  email: string;
  env: OidcEnv;
}) {
  return {
    tenantId: input.config.tenantId,
    workspaceId: input.config.workspaceId,
    role: input.email && bootstrapOwnerEmails(input.env).includes(input.email)
      ? "owner" as const
      : input.config.role
  };
}

function isOidcProviderTimeout(error: unknown) {
  return error instanceof OidcProviderTimeoutError;
}

async function fetchOidcWithTimeout(input: {
  fetcher: OidcFetcher;
  url: string;
  init?: RequestInit;
  timeoutMs: number;
}) {
  const controller = new AbortController();

  return new Promise<Response>((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new OidcProviderTimeoutError(input.timeoutMs));
      controller.abort();
    }, input.timeoutMs);

    input.fetcher(input.url, {
      ...input.init,
      signal: controller.signal
    }).then(resolve, reject).finally(() => {
      clearTimeout(timeout);
    });
  });
}

export async function completeOidcCallback(input: OidcCallbackInput): Promise<OidcCallbackResult> {
  const config = parseConfig(input.env);
  if (!config) {
    return { ok: false, status: 500, reason: "missing oidc configuration" };
  }

  if (!config.sessionSecrets) {
    return { ok: false, status: 500, reason: "missing session secret" };
  }

  const requestUrl = new URL(input.request.url);
  const code = requestUrl.searchParams.get("code")?.trim();
  if (!code) {
    return { ok: false, status: 400, reason: "missing oidc code" };
  }

  const state = requestUrl.searchParams.get("state")?.trim();
  if (!state || state !== cookieValue(input.request, "atlas_oidc_state")) {
    return { ok: false, status: 400, reason: "invalid oidc state" };
  }

  const fetcher = input.fetcher ?? fetch;
  const tokenBody = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: config.redirectUri,
    client_id: config.clientId,
    client_secret: config.clientSecret
  });
  let tokenResponse: Response;
  try {
    tokenResponse = await fetchOidcWithTimeout({
      fetcher,
      url: config.tokenEndpoint,
      timeoutMs: config.requestTimeoutMs,
      init: {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body: tokenBody.toString()
      }
    });
  } catch (error) {
    return isOidcProviderTimeout(error)
      ? { ok: false, status: 504, reason: "oidc provider timeout" }
      : { ok: false, status: 403, reason: "oidc token exchange failed" };
  }

  if (!tokenResponse.ok) {
    return { ok: false, status: 403, reason: "oidc token exchange failed" };
  }

  const tokenPayload = (await tokenResponse.json()) as { access_token?: unknown };
  const accessToken = typeof tokenPayload.access_token === "string" ? tokenPayload.access_token : "";
  if (!accessToken) {
    return { ok: false, status: 403, reason: "oidc token exchange failed" };
  }

  let userInfoResponse: Response;
  try {
    userInfoResponse = await fetchOidcWithTimeout({
      fetcher,
      url: config.userInfoEndpoint,
      timeoutMs: config.requestTimeoutMs,
      init: {
        headers: {
          Authorization: `Bearer ${accessToken}`
        }
      }
    });
  } catch (error) {
    return isOidcProviderTimeout(error)
      ? { ok: false, status: 504, reason: "oidc provider timeout" }
      : { ok: false, status: 403, reason: "oidc userinfo failed" };
  }

  if (!userInfoResponse.ok) {
    return { ok: false, status: 403, reason: "oidc userinfo failed" };
  }

  const userInfo = (await userInfoResponse.json()) as OidcUserInfo;
  const sub = typeof userInfo.sub === "string" && userInfo.sub.trim()
    ? userInfo.sub.trim()
    : undefined;
  const email = typeof userInfo.email === "string" ? userInfo.email.trim().toLowerCase() : "";
  const userId = sub ?? email;
  if (!userId) {
    return { ok: false, status: 403, reason: "oidc userinfo failed" };
  }

  if (email && !domainAllowed(email, config.allowedEmailDomains)) {
    return { ok: false, status: 403, reason: "email domain not allowed" };
  }

  await ensureAtlas2User(userId, {
    provider: "google",
    email: email || undefined,
    emailVerified: userInfo.email_verified === true,
    displayName: typeof userInfo.name === "string" ? userInfo.name : undefined,
    avatarUrl: typeof userInfo.picture === "string" ? userInfo.picture : undefined,
  });
  await acceptPendingAtlas2Invitations(userId, email || undefined);
  await recordOpsEvent({ type: "auth.login", actorUserId: userId, tenantId: config.tenantId });
  await trackServerEvent(input.request, "auth.login", { userId, props: { provider: "google", emailVerified: userInfo.email_verified === true } });

  const store = input.membershipStore ?? resolveMembershipStore({ env: input.env });
  const storedMemberships = await store.findMembershipsForIdentity({
    userId,
    email: email || undefined
  });
  const memberships = storedMemberships.length > 0
    ? membershipClaims(storedMemberships)
    : [defaultMembershipClaim({ config, email, env: input.env })];
  const nowValue = input.now?.() ?? Date.now();
  const nowSeconds = Math.floor(nowValue > 10_000_000_000 ? nowValue / 1000 : nowValue);
  const payload: AtlasSessionTokenPayload = {
    sid: input.sessionId?.() ?? randomUUID(),
    sub: userId,
    exp: nowSeconds + config.sessionTtlSeconds,
    memberships
  };
  const sessionToken = signAtlasSessionToken(payload, config.sessionSecrets);

  return {
    ok: true,
    sessionToken,
    setCookie: buildAtlasSessionCookie(sessionToken, config.sessionTtlSeconds, input.env),
    clearCookies: [
      buildOidcClearCookie("atlas_oidc_state", input.env),
      buildOidcClearCookie("atlas_oidc_nonce", input.env)
    ],
    redirectTo: config.postLoginRedirect,
    payload
  };
}
