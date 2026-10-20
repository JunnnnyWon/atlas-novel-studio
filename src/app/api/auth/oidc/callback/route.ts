import { NextResponse } from "next/server";
import { buildOidcClearCookie, completeOidcCallback, readOidcReturnPath } from "@/lib/atlas-oidc";

export async function GET(request: Request) {
  const result = await completeOidcCallback({
    request,
    env: process.env
  });

  if (!result.ok) {
    return NextResponse.json(
      {
        error: "oidc_login_failed",
        reason: result.reason
      },
      { status: result.status }
    );
  }

  const response = new NextResponse(null, {
    status: 307,
    headers: {
      Location: readOidcReturnPath(request) ?? result.redirectTo
    }
  });
  response.headers.append("Set-Cookie", buildOidcClearCookie("atlas_oidc_next", process.env));
  response.headers.append("Set-Cookie", result.setCookie);
  result.clearCookies.forEach((cookie) => response.headers.append("Set-Cookie", cookie));
  return response;
}
