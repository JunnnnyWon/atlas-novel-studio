import { afterEach, describe, expect, it } from "vitest";
import { signAtlasSessionToken } from "@/lib/atlas-auth";
import { setAdminIdentityLookupForTests } from "@/lib/atlas-admin-auth";
import { GET } from "./route";

const original = {
  mode: process.env.ATLAS_PROJECT_ACCESS_MODE,
  secrets: process.env.ATLAS_SESSION_SECRETS,
  admins: process.env.ATLAS_PLATFORM_ADMINS,
  deepseek: process.env.DEEPSEEK_API_KEY,
};

setAdminIdentityLookupForTests(async (sub) => (sub === "ops-user" ? { provider: "google", email: "ops@x.com", emailVerified: true, displayName: "운영자" } : null));

afterEach(() => {
  restore("ATLAS_PROJECT_ACCESS_MODE", original.mode);
  restore("ATLAS_SESSION_SECRETS", original.secrets);
  restore("ATLAS_PLATFORM_ADMINS", original.admins);
  restore("DEEPSEEK_API_KEY", original.deepseek);
});

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

describe("admin models API", () => {
  it("shows route chains and key presence without secret values", async () => {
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

    const response = await GET(new Request("http://atlas.test/api/admin/models", {
      headers: { cookie: `atlas_session=${token}` },
    }));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.keys.deepseek).toBe(true);
    expect(body.studio.some((route: { task: string }) => route.task === "review")).toBe(true);
    expect(JSON.stringify(body)).not.toContain("sk-secret-value-do-not-leak");
    expect(body.policy.secretValuesStored).toBe(false);
  });
});
