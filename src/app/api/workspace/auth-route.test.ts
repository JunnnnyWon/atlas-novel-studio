import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GET, PUT } from "./route";

const tempRoots: string[] = [];
const originalWorkspaceRoot = process.env.ATLAS_WORKSPACE_ROOT;
const originalWorkspacePath = process.env.ATLAS_WORKSPACE_PATH;
const originalAccessToken = process.env.ATLAS_BETA_ACCESS_TOKEN;

function restoreEnv(key: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}

async function withProtectedWorkspaceRoot() {
  const root = await mkdtemp(join(tmpdir(), "atlas-auth-workspace-"));
  tempRoots.push(root);
  process.env.ATLAS_WORKSPACE_ROOT = root;
  process.env.ATLAS_BETA_ACCESS_TOKEN = "secret";
  delete process.env.ATLAS_WORKSPACE_PATH;
}

afterEach(async () => {
  restoreEnv("ATLAS_WORKSPACE_ROOT", originalWorkspaceRoot);
  restoreEnv("ATLAS_WORKSPACE_PATH", originalWorkspacePath);
  restoreEnv("ATLAS_BETA_ACCESS_TOKEN", originalAccessToken);
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("workspace API beta access auth", () => {
  it("rejects workspace reads when beta auth is configured and no token is sent", async () => {
    await withProtectedWorkspaceRoot();

    const response = await GET(new Request("http://atlas.test/api/workspace"));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({
      error: "unauthorized",
      reason: "missing beta access token"
    });
  });

  it("allows workspace writes when the configured bearer token is sent", async () => {
    await withProtectedWorkspaceRoot();

    const response = await PUT(
      new Request("http://atlas.test/api/workspace", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer secret"
        },
        body: JSON.stringify({
          sources: [],
          canonFacts: []
        })
      })
    );

    expect(response.status).toBe(200);
  });
});
