import { NextResponse } from "next/server";
import {
  buildOidcAuthorizationUrl,
  buildOidcNonceCookie,
  buildOidcReturnCookie,
  safeReturnPath,
  buildOidcStateCookie,
  randomOidcValue
} from "@/lib/atlas-oidc";

export async function GET(request: Request) {
  const state = randomOidcValue();
  const nonce = randomOidcValue();
  const location = buildOidcAuthorizationUrl({
    env: process.env,
    state,
    nonce
  });
  const response = NextResponse.redirect(location);

  response.headers.append("Set-Cookie", buildOidcStateCookie(state, process.env));
  response.headers.append("Set-Cookie", buildOidcNonceCookie(nonce, process.env));
  const next = safeReturnPath(new URL(request.url).searchParams.get("next"));
  if (next) response.headers.append("Set-Cookie", buildOidcReturnCookie(next, process.env));
  return response;
}
