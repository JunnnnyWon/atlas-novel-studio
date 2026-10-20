import { NextResponse } from "next/server";
import {
  atlasAuthMode,
  authenticateAtlasSessionRequest,
  authorizeAtlasRequest,
  unauthorizedAtlasResponse,
  type AtlasProjectRole,
  type AtlasWorkspaceAccessAction,
} from "@/lib/atlas-auth";
import { projectRoleForUser } from "./store";
import { rememberRequestActor } from "@/lib/atlas-route-tracking";

export type Atlas2Actor = {
  userId: string;
  mode: "open" | "beta-token" | "signed-token" | "session";
};

function roleAllows(role: AtlasProjectRole, action: AtlasWorkspaceAccessAction) {
  if (action === "read") return true;
  if (action === "admin") return role === "owner";
  return role === "writer" || role === "owner";
}

export async function requireAtlas2Actor(request: Request): Promise<
  { ok: true; actor: Atlas2Actor } | { ok: false; response: NextResponse }
> {
  const mode = atlasAuthMode();
  if (mode === "session") {
    const auth = await authenticateAtlasSessionRequest(request);
    if (!auth.ok) return { ok: false, response: unauthorizedAtlasResponse(auth) };
    rememberRequestActor(request, auth.userId!);
    return { ok: true, actor: { userId: auth.userId!, mode: "session" } };
  }

  const auth = authorizeAtlasRequest(request);
  if (!auth.ok) return { ok: false, response: unauthorizedAtlasResponse(auth) };
  const userId = mode === "beta-token" ? "atlas-beta-operator" : "atlas-local-user";
  rememberRequestActor(request, userId);
  return {
    ok: true,
    actor: {
      userId,
      mode,
    },
  };
}

export async function requireAtlas2Project(
  request: Request,
  projectId: string,
  action: AtlasWorkspaceAccessAction,
): Promise<
  | { ok: true; actor: Atlas2Actor; role: AtlasProjectRole }
  | { ok: false; response: NextResponse }
> {
  const auth = await requireAtlas2Actor(request);
  if (!auth.ok) return auth;
  const role = await projectRoleForUser(projectId, auth.actor.userId);
  if (!role) {
    return { ok: false, response: NextResponse.json({ error: "작품 접근 권한이 없습니다." }, { status: 403 }) };
  }
  if (!roleAllows(role, action)) {
    return { ok: false, response: NextResponse.json({ error: "이 작업을 수행할 권한이 없습니다." }, { status: 403 }) };
  }
  return { ok: true, actor: auth.actor, role };
}

export function guardAtlas2MutationOrigin(request: Request): NextResponse | null {
  const origin = request.headers.get("origin");
  if (!origin) return null;

  const firstHeaderValue = (name: string) => request.headers.get(name)?.split(",")[0]?.trim();
  const forwardedProto = firstHeaderValue("x-forwarded-proto");
  const forwardedHost = firstHeaderValue("x-forwarded-host");
  const host = forwardedHost || firstHeaderValue("host");
  const requestUrl = new URL(request.url);
  const allowedOrigins = new Set<string>();
  const addOrigin = (value: string | undefined) => {
    if (!value) return;
    try {
      allowedOrigins.add(new URL(value).origin);
    } catch {
      // Invalid operator configuration must never broaden origin access.
    }
  };

  addOrigin(host
    ? `${forwardedProto || requestUrl.protocol.replace(":", "")}://${host}`
    : requestUrl.origin);
  addOrigin(process.env.ATLAS_DEPLOYMENT_URL);
  (process.env.ATLAS_ALLOWED_ORIGINS ?? "").split(",").forEach((value) => addOrigin(value.trim()));

  try {
    if (allowedOrigins.has(new URL(origin).origin)) return null;
  } catch {
    // Malformed browser origins are rejected below.
  }

  return NextResponse.json({ error: "허용되지 않은 요청 출처입니다." }, { status: 403 });
}
