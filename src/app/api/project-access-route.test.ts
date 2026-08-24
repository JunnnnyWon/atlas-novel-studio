import { afterEach, describe, expect, it } from "vitest";
import { signAtlasSessionToken } from "../../lib/atlas-auth";
import { POST as agentPost } from "./agent/route";
import { GET as auditGet } from "./audit/route";
import { GET as bibleGet } from "./bible/route";
import { POST as canonPost } from "./canon/route";
import { POST as contextPost } from "./context/route";
import { GET as exportGet } from "./export/route";
import { POST as importPost } from "./import/route";
import { GET as membershipsGet } from "./memberships/route";
import { GET as readerGet } from "./reader/route";
import { POST as reviewPost } from "./review/route";
import { POST as scenePost } from "./scene/route";
import { POST as uploadPost } from "./upload/route";
import { GET as workspaceGet, PUT as workspacePut } from "./workspace/route";

const originalAccessMode = process.env.ATLAS_PROJECT_ACCESS_MODE;
const originalUserTokenSecret = process.env.ATLAS_USER_TOKEN_SECRET;
const originalSessionSecrets = process.env.ATLAS_SESSION_SECRETS;
const originalBetaToken = process.env.ATLAS_BETA_ACCESS_TOKEN;

function restoreEnv(key: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}

afterEach(() => {
  restoreEnv("ATLAS_PROJECT_ACCESS_MODE", originalAccessMode);
  restoreEnv("ATLAS_USER_TOKEN_SECRET", originalUserTokenSecret);
  restoreEnv("ATLAS_SESSION_SECRETS", originalSessionSecrets);
  restoreEnv("ATLAS_BETA_ACCESS_TOKEN", originalBetaToken);
});

function scopedRequest(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("X-Atlas-Tenant", "Writer A");
  headers.set("X-Atlas-Workspace", "Novel 1");
  return new Request(`http://atlas.test${path}`, { ...init, headers });
}

describe("project access route guard", () => {
  it.each([
    ["GET /api/workspace", () => workspaceGet(scopedRequest("/api/workspace"))],
    [
      "PUT /api/workspace",
      () => workspacePut(scopedRequest("/api/workspace", { method: "PUT", body: JSON.stringify({ sources: [], canonFacts: [] }) }))
    ],
    [
      "POST /api/import",
      () => importPost(scopedRequest("/api/import", { method: "POST", body: JSON.stringify({ text: "메모" }) }))
    ],
    [
      "POST /api/upload",
      () => {
        const formData = new FormData();
        formData.set("file", new File(["메모"], "memo.txt", { type: "text/plain" }));
        return uploadPost(scopedRequest("/api/upload", { method: "POST", body: formData }));
      }
    ],
    [
      "POST /api/canon",
      () => canonPost(scopedRequest("/api/canon", { method: "POST", body: JSON.stringify({}) }))
    ],
    [
      "POST /api/context",
      () => contextPost(scopedRequest("/api/context", { method: "POST", body: JSON.stringify({ query: "회귀" }) }))
    ],
    ["GET /api/bible", () => bibleGet(scopedRequest("/api/bible"))],
    [
      "POST /api/agent",
      () => agentPost(scopedRequest("/api/agent", { method: "POST", body: JSON.stringify({ task: "context_qa" }) }))
    ],
    ["GET /api/audit", () => auditGet(scopedRequest("/api/audit"))],
    ["GET /api/memberships", () => membershipsGet(scopedRequest("/api/memberships"))],
    [
      "POST /api/review",
      () => reviewPost(scopedRequest("/api/review", { method: "POST", body: JSON.stringify({ draft: "초안" }) }))
    ],
    [
      "POST /api/scene",
      () => scenePost(scopedRequest("/api/scene", { method: "POST", body: JSON.stringify({ tone: "의심" }) }))
    ],
    ["GET /api/reader", () => readerGet(scopedRequest("/api/reader"))],
    ["GET /api/export", () => exportGet(scopedRequest("/api/export"))]
  ])("rejects %s without a signed user token when project access is enabled", async (_label, callRoute) => {
    process.env.ATLAS_PROJECT_ACCESS_MODE = "signed-token";
    process.env.ATLAS_USER_TOKEN_SECRET = "user-secret";
    delete process.env.ATLAS_BETA_ACCESS_TOKEN;

    const response = await callRoute();
    const payload = await response.json();

    expect(response.status).toBe(401);
    expect(payload).toMatchObject({
      error: "unauthorized",
      mode: "signed-token",
      reason: "missing user token"
    });
  });

  it.each([
    ["GET /api/workspace", () => workspaceGet(scopedRequest("/api/workspace"))],
    [
      "PUT /api/workspace",
      () => workspacePut(scopedRequest("/api/workspace", { method: "PUT", body: JSON.stringify({ sources: [], canonFacts: [] }) }))
    ],
    [
      "POST /api/import",
      () => importPost(scopedRequest("/api/import", { method: "POST", body: JSON.stringify({ text: "메모" }) }))
    ],
    [
      "POST /api/upload",
      () => {
        const formData = new FormData();
        formData.set("file", new File(["메모"], "memo.txt", { type: "text/plain" }));
        return uploadPost(scopedRequest("/api/upload", { method: "POST", body: formData }));
      }
    ],
    [
      "POST /api/canon",
      () => canonPost(scopedRequest("/api/canon", { method: "POST", body: JSON.stringify({}) }))
    ],
    [
      "POST /api/context",
      () => contextPost(scopedRequest("/api/context", { method: "POST", body: JSON.stringify({ query: "회귀" }) }))
    ],
    ["GET /api/bible", () => bibleGet(scopedRequest("/api/bible"))],
    [
      "POST /api/agent",
      () => agentPost(scopedRequest("/api/agent", { method: "POST", body: JSON.stringify({ task: "context_qa" }) }))
    ],
    ["GET /api/audit", () => auditGet(scopedRequest("/api/audit"))],
    ["GET /api/memberships", () => membershipsGet(scopedRequest("/api/memberships"))],
    [
      "POST /api/review",
      () => reviewPost(scopedRequest("/api/review", { method: "POST", body: JSON.stringify({ draft: "초안" }) }))
    ],
    [
      "POST /api/scene",
      () => scenePost(scopedRequest("/api/scene", { method: "POST", body: JSON.stringify({ tone: "의심" }) }))
    ],
    ["GET /api/reader", () => readerGet(scopedRequest("/api/reader"))],
    ["GET /api/export", () => exportGet(scopedRequest("/api/export"))]
  ])("rejects %s without a session token when session project access is enabled", async (_label, callRoute) => {
    process.env.ATLAS_PROJECT_ACCESS_MODE = "session";
    process.env.ATLAS_SESSION_SECRETS = "current:session-secret";
    delete process.env.ATLAS_BETA_ACCESS_TOKEN;

    const response = await callRoute();
    const payload = await response.json();

    expect(response.status).toBe(401);
    expect(payload).toMatchObject({
      error: "unauthorized",
      mode: "session",
      reason: "missing session token"
    });
  });

  it("allows workspace access with a valid session token", async () => {
    process.env.ATLAS_PROJECT_ACCESS_MODE = "session";
    process.env.ATLAS_SESSION_SECRETS = "current:session-secret";
    delete process.env.ATLAS_BETA_ACCESS_TOKEN;
    const token = signAtlasSessionToken(
      {
        sid: "session-route",
        sub: "user-1",
        memberships: [{ tenantId: "writer-a", workspaceId: "novel-1", role: "viewer" }]
      },
      "current:session-secret"
    );

    const response = await workspaceGet(scopedRequest("/api/workspace", {
      headers: { "X-Atlas-Session": token }
    }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      sources: [],
      canonFacts: []
    });
  });
});
