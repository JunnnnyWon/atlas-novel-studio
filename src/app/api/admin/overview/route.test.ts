import { afterEach, describe, expect, it } from "vitest";
import { signAtlasSessionToken } from "@/lib/atlas-auth";
import { setAdminIdentityLookupForTests } from "@/lib/atlas-admin-auth";
import { setAdminQueryForTests } from "@/lib/atlas-admin-store";
import { GET as overviewGet } from "./route";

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

function adminRequest(path = "http://atlas.test/api/admin/overview") {
  process.env.ATLAS_PROJECT_ACCESS_MODE = "session";
  process.env.ATLAS_SESSION_SECRETS = "current:admin-test-secret";
  process.env.ATLAS_PLATFORM_ADMINS = "ops@x.com";
  const token = signAtlasSessionToken({
    sid: "sid-1",
    sub: "ops-user",
    exp: Math.floor(Date.now() / 1000) + 120,
    memberships: [],
  }, process.env.ATLAS_SESSION_SECRETS);
  return new Request(path, { headers: { cookie: `atlas_session=${token}` } });
}

describe("admin overview API", () => {
  it("returns 403 without a platform admin session", async () => {
    process.env.ATLAS_PROJECT_ACCESS_MODE = "session";
    process.env.ATLAS_SESSION_SECRETS = "current:admin-test-secret";
    process.env.ATLAS_PLATFORM_ADMINS = "ops@x.com";
    const response = await overviewGet(new Request("http://atlas.test/api/admin/overview"));
    expect(response.status).toBe(401);
  });

  it("returns a redacted command-center payload", async () => {
    setAdminQueryForTests(async (text) => {
      if (text.includes("FROM atlas_users")) {
        return { rows: [{ total: "3", dau: "1", wau: "2" }] };
      }
      if (text.includes("FROM atlas_projects") && text.includes("COUNT")) {
        return { rows: [{ total: "4", active_today: "1", live: "4" }] };
      }
      if (text.includes("FROM atlas_usage_events") && text.includes("GROUP BY provider")) {
        return { rows: [{
          provider: "deepseek",
          model: "deepseek-flash",
          run_count: "2",
          total_cost_usd: "0.04",
          fallback_run_count: "0",
          failed_attempt_count: "0",
          local_run_count: "0",
          average_latency_ms: "500",
        }] };
      }
      return { rows: [] };
    });

    const response = await overviewGet(adminRequest());
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.kpis).toHaveLength(6);
    expect(body.policy.manuscriptTextStored).toBe(true);
    expect(body.policy.llmTraceRetentionDays).toEqual({ default: 30, withAiContentConsent: 365 });
    expect(body.policy.secretValuesStored).toBe(false);
    expect(JSON.stringify(body)).not.toContain("sk-");
    expect(JSON.stringify(body)).not.toContain("원문이 들어가면 안 된다");
  });
});
