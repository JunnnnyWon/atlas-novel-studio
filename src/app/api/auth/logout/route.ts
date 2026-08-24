import { NextResponse } from "next/server";
import { revokeAtlasSessionRequest } from "@/lib/atlas-auth";
import { buildOidcClearCookie } from "@/lib/atlas-oidc";

export async function POST(request: Request) {
  const result = await revokeAtlasSessionRequest(request, process.env, "logout");
  const response = NextResponse.json(
    result.ok
      ? { ok: true, revoked: true }
      : { ok: false, reason: result.reason },
    { status: result.ok ? 200 : result.status }
  );

  response.headers.append("Set-Cookie", buildOidcClearCookie("atlas_session", process.env));
  return response;
}
