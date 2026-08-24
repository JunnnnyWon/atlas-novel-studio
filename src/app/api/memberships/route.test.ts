import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { signAtlasSessionToken } from "../../../lib/atlas-auth";
import { createFileMembershipStore, setMembershipStoreForTests } from "../../../lib/atlas-memberships";
import { DELETE, GET, PUT } from "./route";

const originalAccessMode = process.env.ATLAS_PROJECT_ACCESS_MODE;
const originalSessionSecrets = process.env.ATLAS_SESSION_SECRETS;
const tempRoots: string[] = [];

function restoreEnv(key: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}

function sessionToken(role: "viewer" | "writer" | "owner") {
  return signAtlasSessionToken(
    {
      sid: `session-${role}`,
      sub: `user-${role}`,
      memberships: [{ tenantId: "writer-a", workspaceId: "novel-1", role }]
    },
    "current:session-secret"
  );
}

function request(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("X-Atlas-Tenant", "Writer A");
  headers.set("X-Atlas-Workspace", "Novel 1");
  headers.set("X-Atlas-Session", sessionToken("owner"));
  return new Request(`http://atlas.test${path}`, { ...init, headers });
}

afterEach(() => {
  restoreEnv("ATLAS_PROJECT_ACCESS_MODE", originalAccessMode);
  restoreEnv("ATLAS_SESSION_SECRETS", originalSessionSecrets);
  setMembershipStoreForTests(undefined);
});

async function tempMembershipPath() {
  const root = await mkdtemp(join(tmpdir(), "atlas-membership-route-"));
  tempRoots.push(root);
  return join(root, "memberships.json");
}

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("membership administration API route", () => {
  it("lets an owner list, upsert, and delete workspace memberships", async () => {
    process.env.ATLAS_PROJECT_ACCESS_MODE = "session";
    process.env.ATLAS_SESSION_SECRETS = "current:session-secret";
    const store = createFileMembershipStore({ path: await tempMembershipPath() });
    setMembershipStoreForTests(store);

    const putResponse = await PUT(request("/api/memberships", {
      method: "PUT",
      body: JSON.stringify({
        userId: "provider-writer",
        email: "Writer@Example.com",
        role: "writer"
      })
    }));
    expect(putResponse.status).toBe(200);
    await expect(putResponse.json()).resolves.toEqual({
      membership: {
        tenantId: "writer-a",
        workspaceId: "novel-1",
        userId: "provider-writer",
        email: "writer@example.com",
        role: "writer"
      }
    });

    const getResponse = await GET(request("/api/memberships"));
    expect(getResponse.status).toBe(200);
    await expect(getResponse.json()).resolves.toEqual({
      tenantId: "writer-a",
      workspaceId: "novel-1",
      memberships: [
        {
          tenantId: "writer-a",
          workspaceId: "novel-1",
          userId: "provider-writer",
          email: "writer@example.com",
          role: "writer"
        }
      ]
    });

    const deleteResponse = await DELETE(request("/api/memberships?userId=provider-writer", {
      method: "DELETE"
    }));
    expect(deleteResponse.status).toBe(200);
    await expect(deleteResponse.json()).resolves.toEqual({ ok: true });

    const afterDeleteResponse = await GET(request("/api/memberships"));
    await expect(afterDeleteResponse.json()).resolves.toMatchObject({
      memberships: []
    });
  });

  it("rejects writer sessions for membership administration", async () => {
    process.env.ATLAS_PROJECT_ACCESS_MODE = "session";
    process.env.ATLAS_SESSION_SECRETS = "current:session-secret";
    setMembershipStoreForTests(createFileMembershipStore({ path: await tempMembershipPath() }));
    const headers = {
      "X-Atlas-Tenant": "Writer A",
      "X-Atlas-Workspace": "Novel 1",
      "X-Atlas-Session": sessionToken("writer")
    };

    const response = await GET(new Request("http://atlas.test/api/memberships", { headers }));
    const payload = await response.json();

    expect(response.status).toBe(403);
    expect(payload).toMatchObject({
      error: "unauthorized",
      mode: "session",
      reason: "insufficient project role"
    });
  });
});
