import { afterEach, describe, expect, it, vi } from "vitest";
import { authorizeAtlasWorkspaceRequest } from "../../../../lib/atlas-auth";
import { GET as callbackGet } from "./callback/route";
import { GET as startGet } from "./start/route";

const originalEnv = {
  ATLAS_OIDC_AUTHORIZATION_ENDPOINT: process.env.ATLAS_OIDC_AUTHORIZATION_ENDPOINT,
  ATLAS_OIDC_TOKEN_ENDPOINT: process.env.ATLAS_OIDC_TOKEN_ENDPOINT,
  ATLAS_OIDC_USERINFO_ENDPOINT: process.env.ATLAS_OIDC_USERINFO_ENDPOINT,
  ATLAS_OIDC_CLIENT_ID: process.env.ATLAS_OIDC_CLIENT_ID,
  ATLAS_OIDC_CLIENT_SECRET: process.env.ATLAS_OIDC_CLIENT_SECRET,
  ATLAS_OIDC_REDIRECT_URI: process.env.ATLAS_OIDC_REDIRECT_URI,
  ATLAS_OIDC_DEFAULT_TENANT: process.env.ATLAS_OIDC_DEFAULT_TENANT,
  ATLAS_OIDC_DEFAULT_WORKSPACE: process.env.ATLAS_OIDC_DEFAULT_WORKSPACE,
  ATLAS_OIDC_DEFAULT_ROLE: process.env.ATLAS_OIDC_DEFAULT_ROLE,
  ATLAS_SESSION_SECRETS: process.env.ATLAS_SESSION_SECRETS
};

function restoreEnv(key: keyof typeof originalEnv) {
  const value = originalEnv[key];
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}

function configureOidcEnv() {
  process.env.ATLAS_OIDC_AUTHORIZATION_ENDPOINT = "https://login.example.com/authorize";
  process.env.ATLAS_OIDC_TOKEN_ENDPOINT = "https://login.example.com/token";
  process.env.ATLAS_OIDC_USERINFO_ENDPOINT = "https://login.example.com/userinfo";
  process.env.ATLAS_OIDC_CLIENT_ID = "atlas-client";
  process.env.ATLAS_OIDC_CLIENT_SECRET = "provider-secret";
  process.env.ATLAS_OIDC_REDIRECT_URI = "https://atlas.example.com/api/auth/oidc/callback";
  process.env.ATLAS_OIDC_DEFAULT_TENANT = "writer-a";
  process.env.ATLAS_OIDC_DEFAULT_WORKSPACE = "novel-1";
  process.env.ATLAS_OIDC_DEFAULT_ROLE = "writer";
  process.env.ATLAS_SESSION_SECRETS = "current:session-secret";
}

afterEach(() => {
  vi.unstubAllGlobals();
  Object.keys(originalEnv).forEach((key) => restoreEnv(key as keyof typeof originalEnv));
});

describe("OIDC auth routes", () => {
  it("redirects to the provider and sets state cookies", async () => {
    configureOidcEnv();

    const response = await startGet(new Request("http://localhost/api/auth/oidc/start?next=%2Fadmin"));
    const location = response.headers.get("location") ?? "";
    const setCookie = response.headers.get("set-cookie") ?? "";

    expect(response.status).toBe(307);
    expect(location).toContain("https://login.example.com/authorize?");
    expect(location).toContain("client_id=atlas-client");
    expect(location).toContain("response_type=code");
    expect(setCookie).toContain("atlas_oidc_state=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("atlas_oidc_next=%2Fadmin");
    expect(JSON.stringify({ location, setCookie })).not.toContain("provider-secret");
  });

  it("ignores an off-site return path", async () => {
    configureOidcEnv();
    const response = await startGet(new Request("http://localhost/api/auth/oidc/start?next=https%3A%2F%2Fevil.example"));
    expect(response.headers.get("set-cookie") ?? "").not.toContain("atlas_oidc_next");
  });

  it("issues an Atlas session cookie after provider callback", async () => {
    configureOidcEnv();
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url === "https://login.example.com/token") {
        expect(String(init?.body)).toContain("client_secret=provider-secret");
        return Response.json({ access_token: "provider-access-token", token_type: "Bearer" });
      }

      return Response.json({
        sub: "provider-user-route",
        email: "writer@example.com",
        email_verified: true
      });
    });

    const response = await callbackGet(
      new Request("https://atlas.example.com/api/auth/oidc/callback?code=provider-code&state=state-1", {
        headers: { Cookie: "atlas_oidc_state=state-1; atlas_oidc_next=%2Fadmin" }
      })
    );
    const setCookie = response.headers.get("set-cookie") ?? "";
    const token = setCookie.match(/atlas_session=([^;]+)/)?.[1] ?? "";

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/admin");
    expect(setCookie).toContain("atlas_oidc_next=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
    expect(token).not.toBe("");
    expect(JSON.stringify({ setCookie })).not.toContain("provider-secret");

    const auth = await authorizeAtlasWorkspaceRequest(
      new Request("https://atlas.example.com/api/workspace", {
        headers: { "X-Atlas-Session": token }
      }),
      { tenantId: "writer-a", workspaceId: "novel-1" },
      "write",
      {
        ATLAS_PROJECT_ACCESS_MODE: "session",
        ATLAS_SESSION_SECRETS: "current:session-secret"
      }
    );

    expect(auth).toMatchObject({
      ok: true,
      userId: "provider-user-route",
      role: "writer"
    });
  });
});
