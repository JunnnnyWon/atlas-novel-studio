import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import {
  atlasAuthMode,
  authenticateAtlasSessionRequest,
  unauthorizedAtlasResponse,
} from "./atlas-auth";
import { requireAtlas2Actor } from "./atlas2/access";
import { atlas2Database, hasAtlas2Postgres } from "./atlas2/store";

type AuthEnv = Record<string, string | undefined>;

export type PlatformAdminActor = {
  userId: string;
  email: string | null;
  displayName: string | null;
};

function currentEnv(): AuthEnv {
  return typeof process === "undefined" ? {} : process.env;
}

/** The only sign-in provider allowed into the admin console. */
export const PLATFORM_ADMIN_PROVIDER = "google";

/** Admin allowlist: email addresses only. Entries without "@" are ignored. */
export function parsePlatformAdmins(env: AuthEnv = currentEnv()): string[] {
  return (env.ATLAS_PLATFORM_ADMINS ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.includes("@"));
}

export type PlatformAdminIdentity = {
  provider: string | null;
  email: string | null;
  emailVerified: boolean;
};

/** A platform admin is a Google account whose verified email is on the allowlist. */
export function isPlatformAdminIdentity(input: PlatformAdminIdentity, env: AuthEnv = currentEnv()): boolean {
  const allow = parsePlatformAdmins(env);
  if (allow.length === 0) return false;
  if (input.provider !== PLATFORM_ADMIN_PROVIDER || !input.emailVerified) return false;
  const email = input.email?.trim().toLowerCase();
  return Boolean(email && allow.includes(email));
}

export type AdminIdentityRecord = PlatformAdminIdentity & { displayName: string | null };
export type AdminIdentityLookup = (providerSubject: string) => Promise<AdminIdentityRecord | null>;

let lookupOverride: AdminIdentityLookup | undefined;

export function setAdminIdentityLookupForTests(lookup?: AdminIdentityLookup) {
  lookupOverride = lookup;
}

/** Reads the Google account behind a session subject. Other providers never match. */
export async function lookupGoogleIdentity(providerSubject: string): Promise<AdminIdentityRecord | null> {
  if (lookupOverride) return lookupOverride(providerSubject);
  if (!hasAtlas2Postgres()) return null;
  const result = await (await atlas2Database()).query<{ email: string | null; email_verified: boolean; display_name: string | null }>(
    `SELECT email, email_verified, display_name FROM atlas_users
     WHERE provider_subject = $1 AND oidc_provider = $2
     LIMIT 1`,
    [providerSubject, PLATFORM_ADMIN_PROVIDER],
  );
  const row = result.rows[0];
  if (!row) return null;
  return { provider: PLATFORM_ADMIN_PROVIDER, email: row.email, emailVerified: row.email_verified === true, displayName: row.display_name };
}

function tokensEqual(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function providedBreakglassToken(request: Request): string | undefined {
  const header = request.headers.get("x-atlas-ops-breakglass")?.trim();
  if (header) return header;
  const authorization = request.headers.get("authorization")?.trim();
  return authorization?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
}

export function isOpsBreakglass(request: Request, env: AuthEnv = currentEnv()): boolean {
  const expected = env.ATLAS_OPS_BREAKGLASS_TOKEN?.trim();
  const provided = providedBreakglassToken(request);
  if (!expected || !provided) return false;
  return tokensEqual(expected, provided);
}

export function forbiddenAdminResponse(message = "플랫폼 운영자 권한이 없습니다.") {
  return NextResponse.json({ error: "forbidden", reason: message }, { status: 403 });
}

export async function requirePlatformAdmin(
  request: Request,
  env: AuthEnv = currentEnv(),
  lookup: AdminIdentityLookup = lookupGoogleIdentity,
): Promise<
  { ok: true; actor: PlatformAdminActor } | { ok: false; response: NextResponse }
> {
  if (atlasAuthMode(env) !== "session") {
    return { ok: false, response: forbiddenAdminResponse("플랫폼 관리자는 세션 로그인이 필요합니다.") };
  }

  const session = await authenticateAtlasSessionRequest(request, env);
  if (!session.ok) return { ok: false, response: unauthorizedAtlasResponse(session) };

  const actor = await requireAtlas2Actor(request);
  if (!actor.ok) return actor;

  const identity = await lookup(actor.actor.userId);
  if (!identity || !isPlatformAdminIdentity(identity, env)) {
    return { ok: false, response: forbiddenAdminResponse("관리자 Google 계정으로 로그인해야 합니다.") };
  }

  return {
    ok: true,
    actor: {
      userId: actor.actor.userId,
      email: identity.email,
      displayName: identity.displayName,
    },
  };
}

export async function requirePlatformAdminOrBreakglass(
  request: Request,
  env: AuthEnv = currentEnv(),
): Promise<
  | { ok: true; actor: PlatformAdminActor; breakglass: boolean }
  | { ok: false; response: NextResponse }
> {
  if (isOpsBreakglass(request, env)) {
    return {
      ok: true,
      breakglass: true,
      actor: { userId: "breakglass", email: null, displayName: "break-glass" },
    };
  }
  const admin = await requirePlatformAdmin(request, env);
  if (!admin.ok) return admin;
  return { ok: true, actor: admin.actor, breakglass: false };
}
