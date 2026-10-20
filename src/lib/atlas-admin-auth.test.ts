import { afterEach, describe, expect, it } from "vitest";
import { signAtlasSessionToken } from "./atlas-auth";
import {
  isOpsBreakglass,
  isPlatformAdminIdentity,
  parsePlatformAdmins,
  requirePlatformAdmin,
  requirePlatformAdminOrBreakglass,
} from "./atlas-admin-auth";

const original = {
  mode: process.env.ATLAS_PROJECT_ACCESS_MODE,
  secrets: process.env.ATLAS_SESSION_SECRETS,
  admins: process.env.ATLAS_PLATFORM_ADMINS,
  breakglass: process.env.ATLAS_OPS_BREAKGLASS_TOKEN,
};

afterEach(() => {
  restore("ATLAS_PROJECT_ACCESS_MODE", original.mode);
  restore("ATLAS_SESSION_SECRETS", original.secrets);
  restore("ATLAS_PLATFORM_ADMINS", original.admins);
  restore("ATLAS_OPS_BREAKGLASS_TOKEN", original.breakglass);
});

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

function sessionRequest(sub = "ops-user") {
  process.env.ATLAS_PROJECT_ACCESS_MODE = "session";
  process.env.ATLAS_SESSION_SECRETS = "current:admin-test-secret";
  const token = signAtlasSessionToken({
    sid: "sid-1",
    sub,
    exp: Math.floor(Date.now() / 1000) + 120,
    memberships: [],
  }, process.env.ATLAS_SESSION_SECRETS);
  return new Request("http://atlas.test/api/admin/overview", {
    headers: { cookie: `atlas_session=${token}` },
  });
}

describe("platform admin auth", () => {
  const google = (email: string, emailVerified = true) => ({ provider: "google", email, emailVerified });

  it("keeps only email entries in the allowlist", () => {
    expect(parsePlatformAdmins({ ATLAS_PLATFORM_ADMINS: "Ops@X.com, user-1" })).toEqual(["ops@x.com"]);
  });

  it("admits only a verified Google email on the allowlist", () => {
    const env = { ATLAS_PLATFORM_ADMINS: "ops@x.com" };
    expect(isPlatformAdminIdentity(google("OPS@x.com"), env)).toBe(true);
    expect(isPlatformAdminIdentity(google("ops@x.com", false), env)).toBe(false);
    expect(isPlatformAdminIdentity({ provider: "atlas", email: "ops@x.com", emailVerified: true }, env)).toBe(false);
    expect(isPlatformAdminIdentity(google("other@x.com"), env)).toBe(false);
    expect(isPlatformAdminIdentity(google("ops@x.com"), { ATLAS_PLATFORM_ADMINS: "" })).toBe(false);
  });

  it("rejects a signed-in Google user who is not on the allowlist", async () => {
    process.env.ATLAS_PLATFORM_ADMINS = "ops@x.com";
    const result = await requirePlatformAdmin(sessionRequest("ops-user"), process.env, async () => ({ ...google("writer@x.com"), displayName: null }));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(403);
  });

  it("rejects a session whose subject merely equals an allowlist entry", async () => {
    process.env.ATLAS_PLATFORM_ADMINS = "ops-user,ops@x.com";
    const result = await requirePlatformAdmin(sessionRequest("ops-user"), process.env, async () => null);
    expect(result.ok).toBe(false);
  });

  it("accepts the allowlisted verified Google account", async () => {
    process.env.ATLAS_PLATFORM_ADMINS = "ops@x.com";
    const result = await requirePlatformAdmin(sessionRequest("ops-user"), process.env, async () => ({ ...google("ops@x.com"), displayName: "운영자" }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.actor.email).toBe("ops@x.com");
  });

  it("rejects admin routes outside session mode", async () => {
    process.env.ATLAS_PROJECT_ACCESS_MODE = "open";
    process.env.ATLAS_PLATFORM_ADMINS = "ops-user";
    const result = await requirePlatformAdmin(new Request("http://atlas.test/api/admin/overview"));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(403);
  });

  it("accepts a break-glass token only when it matches", () => {
    process.env.ATLAS_OPS_BREAKGLASS_TOKEN = "glass-secret";
    expect(isOpsBreakglass(new Request("http://atlas.test/api/admin/health", {
      headers: { "x-atlas-ops-breakglass": "glass-secret" },
    }))).toBe(true);
    expect(isOpsBreakglass(new Request("http://atlas.test/api/admin/health", {
      headers: { "x-atlas-ops-breakglass": "wrong" },
    }))).toBe(false);
  });

  it("lets break-glass through the health guard", async () => {
    process.env.ATLAS_OPS_BREAKGLASS_TOKEN = "glass-secret";
    const result = await requirePlatformAdminOrBreakglass(new Request("http://atlas.test/api/admin/health", {
      headers: { authorization: "Bearer glass-secret" },
    }));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.breakglass).toBe(true);
  });
});
