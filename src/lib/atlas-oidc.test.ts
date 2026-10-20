import { describe, expect, it } from "vitest";
import { authorizeAtlasWorkspaceRequest } from "./atlas-auth";
import {
  buildAtlasSessionCookie,
  buildOidcAuthorizationUrl,
  buildOidcStateCookie,
  completeOidcCallback
} from "./atlas-oidc";

const oidcEnv = {
  ATLAS_OIDC_AUTHORIZATION_ENDPOINT: "https://login.example.com/authorize",
  ATLAS_OIDC_TOKEN_ENDPOINT: "https://login.example.com/token",
  ATLAS_OIDC_USERINFO_ENDPOINT: "https://login.example.com/userinfo",
  ATLAS_OIDC_CLIENT_ID: "atlas-client",
  ATLAS_OIDC_CLIENT_SECRET: "provider-secret",
  ATLAS_OIDC_REDIRECT_URI: "https://atlas.example.com/api/auth/oidc/callback",
  ATLAS_OIDC_DEFAULT_TENANT: "writer-a",
  ATLAS_OIDC_DEFAULT_WORKSPACE: "novel-1",
  ATLAS_OIDC_DEFAULT_ROLE: "writer",
  ATLAS_SESSION_SECRETS: "current:session-secret"
};

describe("atlas OIDC login", () => {
  it("marks OIDC and session cookies secure when deployment mode is production", () => {
    const env = { ATLAS_DEPLOYMENT_MODE: "production" };

    expect(buildOidcStateCookie("state-1", env)).toContain("; Secure");
    expect(buildAtlasSessionCookie("session-token", 3600, env)).toContain("; Secure");
  });

  it("builds an authorization URL with state and nonce", () => {
    const url = buildOidcAuthorizationUrl({
      env: oidcEnv,
      state: "state-1",
      nonce: "nonce-1"
    });

    expect(url.href).toContain("https://login.example.com/authorize?");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("client_id")).toBe("atlas-client");
    expect(url.searchParams.get("redirect_uri")).toBe("https://atlas.example.com/api/auth/oidc/callback");
    expect(url.searchParams.get("scope")).toBe("openid email profile");
    expect(url.searchParams.get("state")).toBe("state-1");
    expect(url.searchParams.get("nonce")).toBe("nonce-1");
  });

  it("exchanges an authorization code for an Atlas session token", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const result = await completeOidcCallback({
      request: new Request("https://atlas.example.com/api/auth/oidc/callback?code=provider-code&state=state-1", {
        headers: { Cookie: "atlas_oidc_state=state-1" }
      }),
      env: oidcEnv,
      now: () => 1_800_000_000,
      sessionId: () => "session-oidc-1",
      fetcher: async (url, init) => {
        calls.push({ url, init });
        if (url === "https://login.example.com/token") {
          expect(String(init?.body)).toContain("code=provider-code");
          expect(String(init?.body)).toContain("client_secret=provider-secret");
          return Response.json({ access_token: "provider-access-token", token_type: "Bearer" });
        }

        expect(init?.headers).toMatchObject({
          Authorization: "Bearer provider-access-token"
        });
        return Response.json({
          sub: "provider-user-1",
          email: "writer@example.com",
          email_verified: true
        });
      }
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected OIDC callback success");

    const auth = await authorizeAtlasWorkspaceRequest(
      new Request("https://atlas.example.com/api/workspace", {
        headers: { "X-Atlas-Session": result.sessionToken }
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
      mode: "session",
      actor: "session-user",
      userId: "provider-user-1",
      role: "writer"
    });
    expect(result.setCookie).toContain("atlas_session=");
    expect(result.setCookie).toContain("HttpOnly");
    expect(result.setCookie).toContain("SameSite=Lax");
    expect(JSON.stringify(result)).not.toContain("provider-secret");
    expect(calls.map((call) => call.url)).toEqual([
      "https://login.example.com/token",
      "https://login.example.com/userinfo"
    ]);
  });

  it("uses stored memberships for OIDC session claims before default mapping", async () => {
    const result = await completeOidcCallback({
      request: new Request("https://atlas.example.com/api/auth/oidc/callback?code=provider-code&state=state-1", {
        headers: { Cookie: "atlas_oidc_state=state-1" }
      }),
      env: oidcEnv,
      sessionId: () => "session-membership-1",
      membershipStore: {
        kind: "file",
        listWorkspaceMemberships: async () => [],
        upsertMembership: async (membership) => membership,
        deleteMembership: async () => {},
        findMembershipsForIdentity: async () => [
          {
            userId: "provider-user-1",
            email: "writer@example.com",
            tenantId: "writer-b",
            workspaceId: "novel-2",
            role: "owner"
          }
        ]
      },
      fetcher: async (url) => {
        if (url === "https://login.example.com/token") {
          return Response.json({ access_token: "provider-access-token", token_type: "Bearer" });
        }

        return Response.json({
          sub: "provider-user-1",
          email: "writer@example.com",
          email_verified: true
        });
      }
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected OIDC callback success");
    expect(result.payload.memberships).toEqual([
      {
        tenantId: "writer-b",
        workspaceId: "novel-2",
        role: "owner"
      }
    ]);
  });

  it("grants an explicit bootstrap owner email owner access when no stored membership exists", async () => {
    const result = await completeOidcCallback({
      request: new Request("https://atlas.example.com/api/auth/oidc/callback?code=provider-code&state=state-1", {
        headers: { Cookie: "atlas_oidc_state=state-1" }
      }),
      env: {
        ...oidcEnv,
        ATLAS_OIDC_BOOTSTRAP_OWNER_EMAILS: "owner@example.com, other@example.com"
      },
      sessionId: () => "session-bootstrap-owner",
      membershipStore: {
        kind: "file",
        listWorkspaceMemberships: async () => [],
        upsertMembership: async (membership) => membership,
        deleteMembership: async () => {},
        findMembershipsForIdentity: async () => []
      },
      fetcher: async (url) => {
        if (url === "https://login.example.com/token") {
          return Response.json({ access_token: "provider-access-token", token_type: "Bearer" });
        }

        return Response.json({
          sub: "provider-owner",
          email: "Owner@Example.com",
          email_verified: true
        });
      }
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected OIDC callback success");
    expect(result.payload.memberships).toEqual([
      {
        tenantId: "writer-a",
        workspaceId: "novel-1",
        role: "owner"
      }
    ]);
  });

  it("rejects callbacks with invalid state", async () => {
    const result = await completeOidcCallback({
      request: new Request("https://atlas.example.com/api/auth/oidc/callback?code=provider-code&state=bad-state", {
        headers: { Cookie: "atlas_oidc_state=state-1" }
      }),
      env: oidcEnv,
      fetcher: async () => {
        throw new Error("token endpoint must not be called");
      }
    });

    expect(result).toMatchObject({
      ok: false,
      status: 400,
      reason: "invalid oidc state"
    });
  });

  it("returns a timeout failure when the OIDC token endpoint stalls", async () => {
    const result = await completeOidcCallback({
      request: new Request("https://atlas.example.com/api/auth/oidc/callback?code=provider-code&state=state-1", {
        headers: { Cookie: "atlas_oidc_state=state-1" }
      }),
      env: {
        ...oidcEnv,
        ATLAS_OIDC_REQUEST_TIMEOUT_MS: "1"
      },
      fetcher: async (_url, init) => new Promise<Response>((_resolve, reject) => {
        expect(init?.signal).toBeInstanceOf(AbortSignal);
        init?.signal?.addEventListener("abort", () => {
          reject(new Error("request aborted"));
        });
      })
    });

    expect(result).toMatchObject({
      ok: false,
      status: 504,
      reason: "oidc provider timeout"
    });
  });

  it("rejects users outside the allowed email domain", async () => {
    const result = await completeOidcCallback({
      request: new Request("https://atlas.example.com/api/auth/oidc/callback?code=provider-code&state=state-1", {
        headers: { Cookie: "atlas_oidc_state=state-1" }
      }),
      env: {
        ...oidcEnv,
        ATLAS_OIDC_ALLOWED_EMAIL_DOMAIN: "example.com"
      },
      fetcher: async (url) => {
        if (url === "https://login.example.com/token") {
          return Response.json({ access_token: "provider-access-token", token_type: "Bearer" });
        }

        return Response.json({
          sub: "provider-user-2",
          email: "writer@blocked.test",
          email_verified: true
        });
      }
    });

    expect(result).toMatchObject({
      ok: false,
      status: 403,
      reason: "email domain not allowed"
    });
    expect(JSON.stringify(result)).not.toContain("provider-access-token");
  });
});

describe("post-login return path", () => {
  it("accepts same-origin paths only", async () => {
    const { safeReturnPath } = await import("./atlas-oidc");
    expect(safeReturnPath("/admin")).toBe("/admin");
    expect(safeReturnPath("/admin?tab=users")).toBe("/admin?tab=users");
    expect(safeReturnPath("//evil.example")).toBeNull();
    expect(safeReturnPath("https://evil.example")).toBeNull();
    expect(safeReturnPath("/\\evil.example")).toBeNull();
    expect(safeReturnPath("%2F%2Fevil.example")).toBeNull();
    expect(safeReturnPath("")).toBeNull();
  });
});
