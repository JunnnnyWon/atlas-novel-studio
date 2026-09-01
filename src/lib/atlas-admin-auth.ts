import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import {
  atlasAuthMode,
  authenticateAtlasSessionRequest,
  unauthorizedAtlasResponse,
} from "./atlas-auth";
import { requireAtlas2Actor } from "./atlas2/access";
import { atlas2UserProfile } from "./atlas2/store";

type AuthEnv = Record<string, string | undefined>;

export type PlatformAdminActor = {
  userId: string;
  email: string | null;
  displayName: string | null;
};

function currentEnv(): AuthEnv {
  return typeof process === "undefined" ? {} : process.env;
}

export function parsePlatformAdmins(env: AuthEnv = currentEnv()): string[] {
  return (env.ATLAS_PLATFORM_ADMINS ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

export function isPlatformAdminIdentity(input: {
  userId?: string;
  email?: string | null;
  profileId?: string;
}, env: AuthEnv = currentEnv()): boolean {
  const allow = parsePlatformAdmins(env);
  if (allow.length === 0) return false;
  const candidates = [input.email, input.userId, input.profileId]
    .map((value) => value?.trim().toLowerCase())
    .filter((value): value is string => Boolean(value));
  return candidates.some((value) => allow.includes(value));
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

export async function requirePlatformAdmin(request: Request, env: AuthEnv = currentEnv()): Promise<
  { ok: true; actor: PlatformAdminActor } | { ok: false; response: NextResponse }
> {
  if (atlasAuthMode(env) !== "session") {
    return { ok: false, response: forbiddenAdminResponse("플랫폼 관리자는 세션 로그인이 필요합니다.") };
  }

  const session = await authenticateAtlasSessionRequest(request, env);
  if (!session.ok) return { ok: false, response: unauthorizedAtlasResponse(session) };

  const actor = await requireAtlas2Actor(request);
  if (!actor.ok) return actor;

  const profile = await atlas2UserProfile(actor.actor.userId);
  if (!isPlatformAdminIdentity({
    userId: actor.actor.userId,
    email: profile.email,
    profileId: profile.id,
  }, env)) {
    return { ok: false, response: forbiddenAdminResponse() };
  }

  return {
    ok: true,
    actor: {
      userId: actor.actor.userId,
      email: profile.email,
      displayName: profile.displayName,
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
