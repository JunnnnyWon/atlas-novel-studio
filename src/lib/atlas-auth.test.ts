import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  authorizeAtlasRequest,
  authorizeAtlasWorkspaceRequest,
  createFileSessionRevocationStore,
  createPostgresSessionRevocationStore,
  revokeAtlasSessionRequest,
  setAtlasSessionRevocationStoreForTests,
  signAtlasSessionToken,
  signAtlasUserToken
} from "./atlas-auth";

describe("atlas beta access auth", () => {
  it("allows requests when no beta token is configured", () => {
    const result = authorizeAtlasRequest(new Request("http://atlas.test/api/workspace"), {});

    expect(result).toMatchObject({
      ok: true,
      mode: "open"
    });
  });

  it("rejects requests without a token when beta auth is configured", () => {
    const result = authorizeAtlasRequest(new Request("http://atlas.test/api/workspace"), {
      ATLAS_BETA_ACCESS_TOKEN: "secret"
    });

    expect(result).toMatchObject({
      ok: false,
      mode: "beta-token",
      status: 401,
      reason: "missing beta access token"
    });
  });

  it("accepts HttpOnly beta session cookies before bearer tokens", () => {
    const result = authorizeAtlasRequest(
      new Request("http://atlas.test/api/workspace", {
        headers: { cookie: "atlas_beta_session=secret" }
      }),
      { ATLAS_BETA_ACCESS_TOKEN: "secret" }
    );
    expect(result).toMatchObject({ ok: true, mode: "beta-token", actor: "beta-user" });
  });

  it("accepts authorization bearer tokens", () => {
    const result = authorizeAtlasRequest(
      new Request("http://atlas.test/api/workspace", {
        headers: { Authorization: "Bearer secret" }
      }),
      { ATLAS_BETA_ACCESS_TOKEN: "secret" }
    );

    expect(result).toMatchObject({
      ok: true,
      mode: "beta-token",
      actor: "beta-user"
    });
  });

  it("accepts x-atlas-beta-key tokens", () => {
    const result = authorizeAtlasRequest(
      new Request("http://atlas.test/api/workspace", {
        headers: { "X-Atlas-Beta-Key": "secret" }
      }),
      { ATLAS_BETA_ACCESS_TOKEN: "secret" }
    );

    expect(result.ok).toBe(true);
  });

  it("rejects wrong tokens without echoing the configured token", () => {
    const result = authorizeAtlasRequest(
      new Request("http://atlas.test/api/workspace", {
        headers: { Authorization: "Bearer wrong" }
      }),
      { ATLAS_BETA_ACCESS_TOKEN: "secret" }
    );

    expect(result).toMatchObject({
      ok: false,
      reason: "invalid beta access token"
    });
    expect(JSON.stringify(result)).not.toContain("secret");
  });
});

describe("atlas project access auth", () => {
  const workspace = {
    tenantId: "writer-a",
    workspaceId: "novel-1"
  };

  afterEach(() => {
    setAtlasSessionRevocationStoreForTests(undefined);
  });

  it("keeps project access open when signed-token mode is not configured", async () => {
    const result = await authorizeAtlasWorkspaceRequest(
      new Request("http://atlas.test/api/workspace"),
      workspace,
      "write",
      {}
    );

    expect(result).toMatchObject({
      ok: true,
      mode: "open",
      actor: "local"
    });
  });

  it("rejects signed-token mode when no user token is provided", async () => {
    const result = await authorizeAtlasWorkspaceRequest(
      new Request("http://atlas.test/api/workspace"),
      workspace,
      "read",
      {
        ATLAS_PROJECT_ACCESS_MODE: "signed-token",
        ATLAS_USER_TOKEN_SECRET: "user-secret"
      }
    );

    expect(result).toMatchObject({
      ok: false,
      mode: "signed-token",
      status: 401,
      reason: "missing user token"
    });
  });

  it("allows a writer token for workspace write access", async () => {
    const token = signAtlasUserToken(
      {
        sub: "user-1",
        memberships: [{ tenantId: "writer-a", workspaceId: "novel-1", role: "writer" }]
      },
      "user-secret"
    );
    const result = await authorizeAtlasWorkspaceRequest(
      new Request("http://atlas.test/api/workspace", {
        headers: { "X-Atlas-User-Token": token }
      }),
      workspace,
      "write",
      {
        ATLAS_PROJECT_ACCESS_MODE: "signed-token",
        ATLAS_USER_TOKEN_SECRET: "user-secret"
      }
    );

    expect(result).toMatchObject({
      ok: true,
      mode: "signed-token",
      actor: "project-user",
      userId: "user-1",
      role: "writer"
    });
  });

  it("rejects viewer tokens for workspace write access", async () => {
    const token = signAtlasUserToken(
      {
        sub: "user-1",
        memberships: [{ tenantId: "writer-a", workspaceId: "novel-1", role: "viewer" }]
      },
      "user-secret"
    );
    const result = await authorizeAtlasWorkspaceRequest(
      new Request("http://atlas.test/api/workspace", {
        headers: { "X-Atlas-User-Token": token }
      }),
      workspace,
      "write",
      {
        ATLAS_PROJECT_ACCESS_MODE: "signed-token",
        ATLAS_USER_TOKEN_SECRET: "user-secret"
      }
    );

    expect(result).toMatchObject({
      ok: false,
      mode: "signed-token",
      status: 403,
      reason: "insufficient project role"
    });
    expect(JSON.stringify(result)).not.toContain(token);
  });

  it("rejects tokens without membership for the requested workspace", async () => {
    const token = signAtlasUserToken(
      {
        sub: "user-1",
        memberships: [{ tenantId: "writer-a", workspaceId: "other", role: "owner" }]
      },
      "user-secret"
    );
    const result = await authorizeAtlasWorkspaceRequest(
      new Request("http://atlas.test/api/workspace", {
        headers: { "X-Atlas-User-Token": token }
      }),
      workspace,
      "read",
      {
        ATLAS_PROJECT_ACCESS_MODE: "signed-token",
        ATLAS_USER_TOKEN_SECRET: "user-secret"
      }
    );

    expect(result).toMatchObject({
      ok: false,
      mode: "signed-token",
      status: 403,
      reason: "project membership required"
    });
  });

  it("rejects expired signed user tokens", async () => {
    const token = signAtlasUserToken(
      {
        sub: "user-1",
        exp: 1,
        memberships: [{ tenantId: "writer-a", workspaceId: "novel-1", role: "owner" }]
      },
      "user-secret"
    );
    const result = await authorizeAtlasWorkspaceRequest(
      new Request("http://atlas.test/api/workspace", {
        headers: { "X-Atlas-User-Token": token }
      }),
      workspace,
      "read",
      {
        ATLAS_PROJECT_ACCESS_MODE: "signed-token",
        ATLAS_USER_TOKEN_SECRET: "user-secret"
      }
    );

    expect(result).toMatchObject({
      ok: false,
      mode: "signed-token",
      status: 401,
      reason: "expired user token"
    });
  });

  it("allows active session tokens for workspace write access", async () => {
    const token = signAtlasSessionToken(
      {
        sid: "session-1",
        sub: "user-1",
        memberships: [{ tenantId: "writer-a", workspaceId: "novel-1", role: "writer" }]
      },
      "current:session-secret"
    );
    const result = await authorizeAtlasWorkspaceRequest(
      new Request("http://atlas.test/api/workspace", {
        headers: { "X-Atlas-Session": token }
      }),
      workspace,
      "write",
      {
        ATLAS_PROJECT_ACCESS_MODE: "session",
        ATLAS_SESSION_SECRETS: "current:session-secret"
      }
    );

    expect(result).toMatchObject({
      ok: true,
      mode: "session",
      actor: "session-user",
      userId: "user-1",
      role: "writer"
    });
  });

  it("accepts rotated session keys while signing with the selected key", async () => {
    const oldToken = signAtlasSessionToken(
      {
        sid: "session-old",
        sub: "user-1",
        memberships: [{ tenantId: "writer-a", workspaceId: "novel-1", role: "viewer" }]
      },
      "old:old-secret"
    );
    const result = await authorizeAtlasWorkspaceRequest(
      new Request("http://atlas.test/api/context", {
        headers: { "X-Atlas-Session": oldToken }
      }),
      workspace,
      "read",
      {
        ATLAS_PROJECT_ACCESS_MODE: "session",
        ATLAS_SESSION_SECRETS: "current:new-secret,old:old-secret"
      }
    );

    expect(result).toMatchObject({
      ok: true,
      mode: "session",
      role: "viewer"
    });
  });

  it("rejects revoked session tokens", async () => {
    const token = signAtlasSessionToken(
      {
        sid: "revoked-session",
        sub: "user-1",
        memberships: [{ tenantId: "writer-a", workspaceId: "novel-1", role: "owner" }]
      },
      "current:session-secret"
    );
    setAtlasSessionRevocationStoreForTests({
      isSessionRevoked: async (sessionId) => sessionId === "revoked-session",
      revokeSession: async () => {}
    });

    const result = await authorizeAtlasWorkspaceRequest(
      new Request("http://atlas.test/api/workspace", {
        headers: { "X-Atlas-Session": token }
      }),
      workspace,
      "read",
      {
        ATLAS_PROJECT_ACCESS_MODE: "session",
        ATLAS_SESSION_SECRETS: "current:session-secret"
      }
    );

    expect(result).toMatchObject({
      ok: false,
      mode: "session",
      status: 401,
      reason: "revoked session"
    });
  });

  it("rejects viewer sessions for workspace write access", async () => {
    const token = signAtlasSessionToken(
      {
        sid: "viewer-session",
        sub: "user-1",
        memberships: [{ tenantId: "writer-a", workspaceId: "novel-1", role: "viewer" }]
      },
      "current:session-secret"
    );

    const result = await authorizeAtlasWorkspaceRequest(
      new Request("http://atlas.test/api/workspace", {
        headers: { "X-Atlas-Session": token }
      }),
      workspace,
      "write",
      {
        ATLAS_PROJECT_ACCESS_MODE: "session",
        ATLAS_SESSION_SECRETS: "current:session-secret"
      }
    );

    expect(result).toMatchObject({
      ok: false,
      mode: "session",
      status: 403,
      reason: "insufficient project role"
    });
    expect(JSON.stringify(result)).not.toContain(token);
  });
});

describe("atlas session revocation store", () => {
  const tempRoots: string[] = [];

  afterEach(async () => {
    await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });

  it("ships a PostgreSQL migration for revocable sessions", async () => {
    const sql = await readFile(join(process.cwd(), "db", "migrations", "0003_atlas_sessions.sql"), "utf8");

    expect(sql).toContain("CREATE TABLE IF NOT EXISTS atlas_session_revocations");
    expect(sql).toContain("PRIMARY KEY (session_id)");
    expect(sql).toContain("CREATE INDEX IF NOT EXISTS atlas_session_revocations_revoked_at_idx");
  });

  it("revokes and checks sessions through PostgreSQL queries", async () => {
    const revokedSessions = new Set<string>();
    const queries: Array<{ text: string; values: unknown[] }> = [];
    const store = createPostgresSessionRevocationStore({
      query: async (text, values = []) => {
        queries.push({ text, values });
        if (text.includes("INSERT INTO atlas_session_revocations")) {
          revokedSessions.add(values[0] as string);
          return { rows: [] };
        }

        return {
          rows: revokedSessions.has(values[0] as string)
            ? [{ session_id: values[0] }]
            : []
        };
      }
    });

    expect(await store.isSessionRevoked("session-1")).toBe(false);
    await store.revokeSession("session-1", "logout");
    expect(await store.isSessionRevoked("session-1")).toBe(true);
    expect(queries[0]?.text).toContain("SELECT session_id");
    expect(queries[1]?.text).toContain("INSERT INTO atlas_session_revocations");
    expect(queries[1]?.values).toEqual(["session-1", "logout"]);
  });

  it("revokes and checks sessions through a local file store", async () => {
    const root = await mkdtemp(join(tmpdir(), "atlas-session-revocations-"));
    tempRoots.push(root);
    const store = createFileSessionRevocationStore({
      path: join(root, "session-revocations.json")
    });

    expect(await store.isSessionRevoked("session-local-1")).toBe(false);
    await store.revokeSession("session-local-1", "logout");
    expect(await store.isSessionRevoked("session-local-1")).toBe(true);

    const raw = await readFile(join(root, "session-revocations.json"), "utf8");
    expect(JSON.parse(raw)).toMatchObject({
      revocations: [
        {
          sessionId: "session-local-1",
          reason: "logout"
        }
      ]
    });
  });

  it("uses the configured local revocation path when revoking session requests without PostgreSQL", async () => {
    const root = await mkdtemp(join(tmpdir(), "atlas-session-request-revocations-"));
    tempRoots.push(root);
    const revocationPath = join(root, "revocations.json");
    const token = signAtlasSessionToken(
      {
        sid: "session-request-local",
        sub: "writer-1",
        memberships: [{ tenantId: "writer-a", workspaceId: "novel-1", role: "writer" }]
      },
      "current:session-secret"
    );

    const result = await revokeAtlasSessionRequest(
      new Request("http://atlas.test/api/auth/logout", {
        headers: { "X-Atlas-Session": token }
      }),
      {
        ATLAS_SESSION_SECRETS: "current:session-secret",
        ATLAS_SESSION_REVOCATION_PATH: revocationPath
      },
      "logout"
    );
    const auth = await authorizeAtlasWorkspaceRequest(
      new Request("http://atlas.test/api/workspace", {
        headers: { "X-Atlas-Session": token }
      }),
      { tenantId: "writer-a", workspaceId: "novel-1" },
      "write",
      {
        ATLAS_PROJECT_ACCESS_MODE: "session",
        ATLAS_SESSION_SECRETS: "current:session-secret",
        ATLAS_SESSION_REVOCATION_PATH: revocationPath
      }
    );

    expect(result).toMatchObject({
      ok: true,
      sessionId: "session-request-local"
    });
    expect(auth).toMatchObject({
      ok: false,
      mode: "session",
      reason: "revoked session"
    });
  });
});
