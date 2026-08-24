import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  authorizeAtlasWorkspaceRequest,
  setAtlasSessionRevocationStoreForTests,
  signAtlasSessionToken
} from "../../../../lib/atlas-auth";
import { POST } from "./route";

const originalAccessMode = process.env.ATLAS_PROJECT_ACCESS_MODE;
const originalSessionSecrets = process.env.ATLAS_SESSION_SECRETS;
const originalSessionRevocationPath = process.env.ATLAS_SESSION_REVOCATION_PATH;
const tempRoots: string[] = [];

function restoreEnv(key: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}

afterEach(() => {
  restoreEnv("ATLAS_PROJECT_ACCESS_MODE", originalAccessMode);
  restoreEnv("ATLAS_SESSION_SECRETS", originalSessionSecrets);
  restoreEnv("ATLAS_SESSION_REVOCATION_PATH", originalSessionRevocationPath);
  setAtlasSessionRevocationStoreForTests(undefined);
});

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("session logout route", () => {
  it("revokes the active Atlas session and clears the session cookie", async () => {
    process.env.ATLAS_PROJECT_ACCESS_MODE = "session";
    process.env.ATLAS_SESSION_SECRETS = "current:session-secret";
    const revokedSessions = new Set<string>();
    setAtlasSessionRevocationStoreForTests({
      isSessionRevoked: async (sessionId) => revokedSessions.has(sessionId),
      revokeSession: async (sessionId, reason) => {
        expect(reason).toBe("logout");
        revokedSessions.add(sessionId);
      }
    });
    const token = signAtlasSessionToken(
      {
        sid: "session-logout-1",
        sub: "writer-1",
        memberships: [{ tenantId: "writer-a", workspaceId: "novel-1", role: "writer" }]
      },
      "current:session-secret"
    );

    const response = await POST(
      new Request("http://atlas.test/api/auth/logout", {
        method: "POST",
        headers: { Cookie: `atlas_session=${token}` }
      })
    );
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toEqual({ ok: true, revoked: true });
    expect(response.headers.get("set-cookie")).toContain("atlas_session=;");
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");

    const auth = await authorizeAtlasWorkspaceRequest(
      new Request("http://atlas.test/api/workspace", {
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
      ok: false,
      mode: "session",
      reason: "revoked session"
    });
  });

  it("persists logout revocation to the configured local file store", async () => {
    process.env.ATLAS_PROJECT_ACCESS_MODE = "session";
    process.env.ATLAS_SESSION_SECRETS = "current:session-secret";
    const root = await mkdtemp(join(tmpdir(), "atlas-logout-revocations-"));
    tempRoots.push(root);
    process.env.ATLAS_SESSION_REVOCATION_PATH = join(root, "session-revocations.json");
    const token = signAtlasSessionToken(
      {
        sid: "session-logout-file",
        sub: "writer-1",
        memberships: [{ tenantId: "writer-a", workspaceId: "novel-1", role: "writer" }]
      },
      "current:session-secret"
    );

    const response = await POST(
      new Request("http://atlas.test/api/auth/logout", {
        method: "POST",
        headers: { "X-Atlas-Session": token }
      })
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
        ATLAS_SESSION_REVOCATION_PATH: process.env.ATLAS_SESSION_REVOCATION_PATH
      }
    );

    expect(response.status).toBe(200);
    expect(auth).toMatchObject({
      ok: false,
      mode: "session",
      reason: "revoked session"
    });
  });
});
