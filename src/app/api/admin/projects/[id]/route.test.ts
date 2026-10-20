import { afterEach, describe, expect, it } from "vitest";
import { signAtlasSessionToken } from "@/lib/atlas-auth";
import { setAdminIdentityLookupForTests } from "@/lib/atlas-admin-auth";
import { setAdminQueryForTests } from "@/lib/atlas-admin-store";
import { GET } from "./route";

const original = {
  mode: process.env.ATLAS_PROJECT_ACCESS_MODE,
  secrets: process.env.ATLAS_SESSION_SECRETS,
  admins: process.env.ATLAS_PLATFORM_ADMINS,
  key: process.env.DEEPSEEK_API_KEY,
};

setAdminIdentityLookupForTests(async (sub) => (sub === "ops-user" ? { provider: "google", email: "ops@x.com", emailVerified: true, displayName: "운영자" } : null));

afterEach(() => {
  restore("ATLAS_PROJECT_ACCESS_MODE", original.mode);
  restore("ATLAS_SESSION_SECRETS", original.secrets);
  restore("ATLAS_PLATFORM_ADMINS", original.admins);
  restore("DEEPSEEK_API_KEY", original.key);
  setAdminQueryForTests(undefined);
});

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

function adminRequest(path: string) {
  process.env.ATLAS_PROJECT_ACCESS_MODE = "session";
  process.env.ATLAS_SESSION_SECRETS = "current:admin-test-secret";
  process.env.ATLAS_PLATFORM_ADMINS = "ops@x.com";
  process.env.DEEPSEEK_API_KEY = "sk-secret-value-do-not-leak";
  const token = signAtlasSessionToken({
    sid: "sid-1",
    sub: "ops-user",
    exp: Math.floor(Date.now() / 1000) + 120,
    memberships: [],
  }, process.env.ATLAS_SESSION_SECRETS);
  return new Request(path, { headers: { cookie: `atlas_session=${token}` } });
}

describe("admin project detail API", () => {
  it("rejects anonymous access", async () => {
    process.env.ATLAS_PROJECT_ACCESS_MODE = "session";
    process.env.ATLAS_SESSION_SECRETS = "current:admin-test-secret";
    process.env.ATLAS_PLATFORM_ADMINS = "ops@x.com";
    const response = await GET(new Request("http://atlas.test/api/admin/projects/proj_1"), { params: Promise.resolve({ id: "proj_1" }) });
    expect(response.status).toBe(401);
  });

  it("returns manuscript text for a platform admin without leaking keys", async () => {
    setAdminQueryForTests(async (text) => {
      if (text.includes("FROM atlas_projects p") && text.includes("WHERE p.id")) {
        return {
          rows: [{
            id: "proj_1",
            title: "모바일 편집기 QA",
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            archivedAt: null,
            projectState: { title: "모바일 편집기 QA", topic: "항구", genre: "미스터리" },
            owner_email: "writer@example.com",
            owner_name: "작가",
            owner_id: "u1",
          }],
        };
      }
      if (text.includes("FROM atlas_manuscript_chapters")) {
        return {
          rows: [{
            id: "ch1",
            title: "1화 - 비 오는 항구",
            order: 0,
            content: "비가 내리는 항구에서 서윤은 오래된 지도 한 장을 펼쳤다.",
            version: 1,
            createdAt: Date.now(),
            updatedAt: Date.now(),
            characterCount: 40,
          }],
        };
      }
      return { rows: [] };
    });

    const response = await GET(adminRequest("http://atlas.test/api/admin/projects/proj_1"), { params: Promise.resolve({ id: "proj_1" }) });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.policy.manuscriptTextStored).toBe(true);
    expect(body.project.ownerEmail).toBe("writer@example.com");
    expect(JSON.stringify(body)).toContain("오래된 지도");
    expect(JSON.stringify(body)).not.toContain("sk-secret-value-do-not-leak");
  });
});
