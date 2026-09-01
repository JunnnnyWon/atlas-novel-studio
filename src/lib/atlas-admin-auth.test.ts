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
  it("parses allowlist emails and user ids", () => {
    expect(parsePlatformAdmins({ ATLAS_PLATFORM_ADMINS: "Ops@X.com, user-1" })).toEqual(["ops@x.com", "user-1"]);
    expect(isPlatformAdminIdentity({ userId: "user-1" }, { ATLAS_PLATFORM_ADMINS: "user-1" })).toBe(true);
    expect(isPlatformAdminIdentity({ email: "ops@x.com" }, { ATLAS_PLATFORM_ADMINS: "ops@x.com" })).toBe(true);
    expect(isPlatformAdminIdentity({ userId: "other" }, { ATLAS_PLATFORM_ADMINS: "user-1" })).toBe(false);
    expect(isPlatformAdminIdentity({ userId: "user-1" }, { ATLAS_PLATFORM_ADMINS: "" })).toBe(false);
  });

  it("rejects a signed-in user who is not on the allowlist", async () => {
    process.env.ATLAS_PLATFORM_ADMINS = "someone-else";
    const result = await requirePlatformAdmin(sessionRequest("ops-user"));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(403);
  });

  it("accepts a session whose subject is on the allowlist", async () => {
    process.env.ATLAS_PLATFORM_ADMINS = "ops-user";
    const result = await requirePlatformAdmin(sessionRequest("ops-user"));
    expect(result.ok).toBe(true);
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
