import { NextResponse } from "next/server";
import {
  atlasAuthMode,
  authorizeAtlasRequest,
  buildBetaSessionCookie,
  clearBetaSessionCookie,
} from "@/lib/atlas-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const mode = atlasAuthMode();
  if (mode !== "beta-token") {
    return NextResponse.json({ ok: true, mode });
  }
  const auth = authorizeAtlasRequest(request);
  if (!auth.ok) return NextResponse.json({ ok: false, mode }, { status: 401 });
  return NextResponse.json({ ok: true, mode });
}

export async function POST(request: Request) {
  const mode = atlasAuthMode();
  if (mode !== "beta-token") {
    return NextResponse.json({ error: "베타 접근이 필요하지 않습니다.", mode }, { status: 400 });
  }
  let body: { token?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "본문(JSON)을 읽지 못했습니다." }, { status: 400 });
  }
  const token = body.token?.trim() || "";
  const check = authorizeAtlasRequest(new Request(request.url, {
    headers: { Authorization: `Bearer ${token}` },
  }));
  if (!check.ok) {
    return NextResponse.json({ error: "베타 접근 토큰이 올바르지 않습니다." }, { status: 401 });
  }
  const response = NextResponse.json({ ok: true, mode: "beta-token" });
  response.headers.set("Set-Cookie", buildBetaSessionCookie(token));
  return response;
}

export async function DELETE() {
  const response = NextResponse.json({ ok: true });
  response.headers.set("Set-Cookie", clearBetaSessionCookie());
  return response;
}
