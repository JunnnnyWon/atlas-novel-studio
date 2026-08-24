import { afterEach, describe, expect, it, vi } from "vitest";
import { signAtlasSessionToken } from "@/lib/atlas-auth";

const mocks = vi.hoisted(() => ({ projectRoleForUser: vi.fn() }));
vi.mock("./store", () => ({ projectRoleForUser: mocks.projectRoleForUser }));

import { guardAtlas2MutationOrigin, requireAtlas2Actor, requireAtlas2Project } from "./access";

const originalMode = process.env.ATLAS_PROJECT_ACCESS_MODE;
const originalSecrets = process.env.ATLAS_SESSION_SECRETS;
const originalDeploymentUrl = process.env.ATLAS_DEPLOYMENT_URL;
const originalAllowedOrigins = process.env.ATLAS_ALLOWED_ORIGINS;

afterEach(() => {
  if (originalMode === undefined) delete process.env.ATLAS_PROJECT_ACCESS_MODE;
  else process.env.ATLAS_PROJECT_ACCESS_MODE = originalMode;
  if (originalSecrets === undefined) delete process.env.ATLAS_SESSION_SECRETS;
  else process.env.ATLAS_SESSION_SECRETS = originalSecrets;
  if (originalDeploymentUrl === undefined) delete process.env.ATLAS_DEPLOYMENT_URL;
  else process.env.ATLAS_DEPLOYMENT_URL = originalDeploymentUrl;
  if (originalAllowedOrigins === undefined) delete process.env.ATLAS_ALLOWED_ORIGINS;
  else process.env.ATLAS_ALLOWED_ORIGINS = originalAllowedOrigins;
  mocks.projectRoleForUser.mockReset();
});

function sessionRequest() {
  process.env.ATLAS_PROJECT_ACCESS_MODE = "session";
  process.env.ATLAS_SESSION_SECRETS = "current:test-session-secret";
  const token = signAtlasSessionToken({
    sid: "session-1",
    sub: "google-user-1",
    exp: Math.floor(Date.now() / 1000) + 60,
    memberships: [],
  }, process.env.ATLAS_SESSION_SECRETS);
  return new Request("http://atlas.test/api/atlas2/projects/project-1", {
    headers: { cookie: `atlas_session=${token}` },
  });
}

describe("Atlas2 session authorization", () => {
  it("authenticates a session without trusting embedded memberships", async () => {
    const result = await requireAtlas2Actor(sessionRequest());
    expect(result).toMatchObject({ ok: true, actor: { userId: "google-user-1", mode: "session" } });
  });

  it("checks the current database role for every project request", async () => {
    mocks.projectRoleForUser.mockResolvedValue("viewer");
    const read = await requireAtlas2Project(sessionRequest(), "project-1", "read");
    expect(read.ok).toBe(true);
    const write = await requireAtlas2Project(sessionRequest(), "project-1", "write");
    expect(write.ok).toBe(false);
    if (!write.ok) expect(write.response.status).toBe(403);
    expect(mocks.projectRoleForUser).toHaveBeenCalledTimes(2);
  });
});

describe("Atlas2 mutation origin guard", () => {
  it("accepts a direct same-origin request", () => {
    const request = new Request("https://atlas.test/api/atlas2/projects", {
      headers: { origin: "https://atlas.test" },
    });
    expect(guardAtlas2MutationOrigin(request)).toBeNull();
  });

  it("accepts the public HTTPS origin behind a reverse proxy", () => {
    const request = new Request("http://atlas-app:3000/api/atlas2/projects", {
      headers: {
        origin: "https://atlas.example.com",
        host: "atlas.example.com",
        "x-forwarded-proto": "https",
      },
    });
    expect(guardAtlas2MutationOrigin(request)).toBeNull();
  });

  it("accepts the configured public deployment origin when proxy host headers are internal", () => {
    process.env.ATLAS_DEPLOYMENT_URL = "https://atlas-novel.online";
    const request = new Request("http://atlas-app:3000/api/atlas2/projects", {
      method: "POST",
      headers: {
        origin: "https://atlas-novel.online",
        host: "atlas-app:3000",
        "x-forwarded-proto": "http",
      },
    });
    expect(guardAtlas2MutationOrigin(request)).toBeNull();
  });

  it("accepts an explicitly configured transition origin", () => {
    process.env.ATLAS_DEPLOYMENT_URL = "https://atlas-novel.online";
    process.env.ATLAS_ALLOWED_ORIGINS = "https://atlas.example.com";
    const request = new Request("http://atlas-app:3000/api/atlas2/projects", {
      method: "POST",
      headers: { origin: "https://atlas.example.com" },
    });
    expect(guardAtlas2MutationOrigin(request)).toBeNull();
  });

  it("rejects a different browser origin", () => {
    const request = new Request("http://atlas-app:3000/api/atlas2/projects", {
      headers: {
        origin: "https://evil.example",
        host: "atlas.example.com",
        "x-forwarded-proto": "https",
      },
    });
    expect(guardAtlas2MutationOrigin(request)?.status).toBe(403);
  });
});
