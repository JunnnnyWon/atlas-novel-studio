import { NextResponse } from "next/server";
import {
  buildOidcAuthorizationUrl,
  buildOidcNonceCookie,
  buildOidcStateCookie,
  randomOidcValue
} from "@/lib/atlas-oidc";

export async function GET() {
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
  return response;
}
