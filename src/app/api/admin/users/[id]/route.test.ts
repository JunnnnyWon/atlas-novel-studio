import { afterEach, describe, expect, it } from "vitest";
import { signAtlasSessionToken } from "@/lib/atlas-auth";
import { setAdminIdentityLookupForTests } from "@/lib/atlas-admin-auth";
import { setAdminQueryForTests } from "@/lib/atlas-admin-store";
import { GET } from "./route";

const original = {
  mode: process.env.ATLAS_PROJECT_ACCESS_MODE,
  secrets: process.env.ATLAS_SESSION_SECRETS,
  admins: process.env.ATLAS_PLATFORM_ADMINS,
};

setAdminIdentityLookupForTests(async (sub) => (sub === "ops-user" ? { provider: "google", email: "ops@x.com", emailVerified: true, displayName: "운영자" } : null));

afterEach(() => {
  restore("ATLAS_PROJECT_ACCESS_MODE", original.mode);
  restore("ATLAS_SESSION_SECRETS", original.secrets);
  restore("ATLAS_PLATFORM_ADMINS", original.admins);
  setAdminQueryForTests(undefined);
});

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

describe("admin user detail API", () => {
  it("returns unmasked email and memberships", async () => {
    process.env.ATLAS_PROJECT_ACCESS_MODE = "session";
    process.env.ATLAS_SESSION_SECRETS = "current:admin-test-secret";
    process.env.ATLAS_PLATFORM_ADMINS = "ops@x.com";
    setAdminQueryForTests(async (text) => {
      if (text.includes("FROM atlas_users u") && text.includes("provider_subject")) {
        return {
          rows: [{
            id: "u1",
            email: "writer@example.com",
            displayName: "작가",
            provider: "google",
            createdAt: new Date().toISOString(),
            lastLoginAt: new Date().toISOString(),
          }],
        };
      }
      if (text.includes("FROM atlas2_project_memberships")) {
        return { rows: [{ id: "proj_1", title: "비 오는 항구", updatedAt: new Date().toISOString(), archivedAt: null, role: "owner" }] };
      }
      return { rows: [] };
    });
    const token = signAtlasSessionToken({
      sid: "sid-1",
      sub: "ops-user",
      exp: Math.floor(Date.now() / 1000) + 120,
      memberships: [],
    }, process.env.ATLAS_SESSION_SECRETS);
    const response = await GET(new Request("http://atlas.test/api/admin/users/u1", {
      headers: { cookie: `atlas_session=${token}` },
    }), { params: Promise.resolve({ id: "u1" }) });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.user.email).toBe("writer@example.com");
    expect(body.projects[0].title).toContain("항구");
    expect(body.policy.emailsMasked).toBe(false);
  });
});
