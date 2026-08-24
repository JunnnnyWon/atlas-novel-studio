import { describe, expect, it } from "vitest";
import {
  atlasBetaTokenStorageKey,
  atlasTenantStorageKey,
  atlasWorkspaceStorageKey,
  buildAtlasClientHeaders,
  normalizeAtlasWorkspaceScope,
  normalizeAtlasBetaToken,
  withAtlasClientAuth
} from "./atlas-client-auth";

describe("atlas client beta auth helpers", () => {
  it("normalizes blank beta tokens to an empty string", () => {
    expect(normalizeAtlasBetaToken("  secret  ")).toBe("secret");
    expect(normalizeAtlasBetaToken("   ")).toBe("");
    expect(normalizeAtlasBetaToken(null)).toBe("");
  });

  it("builds authorization headers only when a beta token exists", () => {
    expect(buildAtlasClientHeaders("secret").get("Authorization")).toBe("Bearer secret");
    expect(Object.fromEntries(buildAtlasClientHeaders(""))).toEqual({});
  });

  it("normalizes workspace scope labels", () => {
    expect(normalizeAtlasWorkspaceScope({ tenantId: " Writer A ", workspaceId: " Novel 1 " })).toEqual({
      tenantId: "Writer A",
      workspaceId: "Novel 1"
    });
    expect(normalizeAtlasWorkspaceScope({ tenantId: "   ", workspaceId: null })).toEqual({
      tenantId: "",
      workspaceId: ""
    });
  });

  it("builds tenant and workspace headers when scope exists", () => {
    const headers = buildAtlasClientHeaders("secret", {
      tenantId: "Writer A",
      workspaceId: "Novel 1"
    });

    expect(headers.get("Authorization")).toBe("Bearer secret");
    expect(headers.get("X-Atlas-Tenant")).toBe("Writer A");
    expect(headers.get("X-Atlas-Workspace")).toBe("Novel 1");
  });

  it("adds authorization while preserving existing JSON headers", () => {
    const init = withAtlasClientAuth(
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ ok: true })
      },
      "secret"
    );
    const headers = init.headers as Headers;

    expect(init.method).toBe("PUT");
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(headers.get("Authorization")).toBe("Bearer secret");
    expect(init.body).toBe(JSON.stringify({ ok: true }));
  });

  it("supports Headers input without mutating the original instance", () => {
    const originalHeaders = new Headers({ "X-Atlas-Tenant": "writer-a" });
    const init = withAtlasClientAuth({ headers: originalHeaders }, "secret", {
      tenantId: "writer-b",
      workspaceId: "novel-1"
    });
    const headers = init.headers as Headers;

    expect(originalHeaders.get("Authorization")).toBeNull();
    expect(originalHeaders.get("X-Atlas-Tenant")).toBe("writer-a");
    expect(headers.get("X-Atlas-Tenant")).toBe("writer-b");
    expect(headers.get("X-Atlas-Workspace")).toBe("novel-1");
    expect(headers.get("Authorization")).toBe("Bearer secret");
  });

  it("exposes a stable localStorage key", () => {
    expect(atlasBetaTokenStorageKey).toBe("atlas-service-beta-token-v1");
    expect(atlasTenantStorageKey).toBe("atlas-service-tenant-v1");
    expect(atlasWorkspaceStorageKey).toBe("atlas-service-workspace-id-v1");
  });
});
