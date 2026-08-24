import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  resolveTenantWorkspace,
  sanitizeStorageId,
  tenantWorkspaceFromRequest
} from "./atlas-tenant";

const tempRoots: string[] = [];

async function tempRoot() {
  const root = await mkdtemp(join(tmpdir(), "atlas-tenant-"));
  tempRoots.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("atlas tenant workspace resolver", () => {
  it("normalizes human labels into storage-safe ids", () => {
    expect(sanitizeStorageId(" Team A / ../Novel 01 ", "demo")).toBe("team-a-novel-01");
    expect(sanitizeStorageId("../../../", "demo")).toBe("demo");
    expect(sanitizeStorageId("작가 A", "demo")).toBe("a");
  });

  it("resolves tenant workspace and audit files under the configured root", async () => {
    const root = await tempRoot();
    const workspace = resolveTenantWorkspace({
      root,
      tenantId: "writer-a",
      workspaceId: "novel-1"
    });

    expect(workspace.tenantId).toBe("writer-a");
    expect(workspace.workspaceId).toBe("novel-1");
    expect(workspace.workspacePath).toBe(join(root, "tenants", "writer-a", "workspaces", "novel-1.json"));
    expect(workspace.auditPath).toBe(join(root, "tenants", "writer-a", "audit", "novel-1.jsonl"));
    expect(workspace.usagePath).toBe(join(root, "tenants", "writer-a", "usage", "novel-1.jsonl"));
    expect(workspace.ingestionPath).toBe(join(root, "tenants", "writer-a", "ingestion", "novel-1.json"));
    expect(relative(root, workspace.workspacePath).startsWith(`..${sep}`)).toBe(false);
    expect(relative(root, workspace.auditPath).startsWith(`..${sep}`)).toBe(false);
    expect(relative(root, workspace.usagePath).startsWith(`..${sep}`)).toBe(false);
    expect(relative(root, workspace.ingestionPath).startsWith(`..${sep}`)).toBe(false);
  });

  it("keeps legacy explicit workspace paths when no tenant headers are present", async () => {
    const root = await tempRoot();
    const explicitWorkspacePath = join(root, "legacy", "workspace.json");
    const workspace = tenantWorkspaceFromRequest(undefined, {
      root,
      explicitWorkspacePath
    });

    expect(workspace.tenantId).toBe("demo");
    expect(workspace.workspaceId).toBe("default");
    expect(workspace.workspacePath).toBe(explicitWorkspacePath);
    expect(workspace.auditPath).toBe(join(root, "tenants", "demo", "audit", "default.jsonl"));
    expect(workspace.usagePath).toBe(join(root, "tenants", "demo", "usage", "default.jsonl"));
    expect(workspace.ingestionPath).toBe(join(root, "tenants", "demo", "ingestion", "default.json"));
  });

  it("uses tenant headers instead of the legacy explicit workspace path", async () => {
    const root = await tempRoot();
    const explicitWorkspacePath = join(root, "legacy", "workspace.json");
    const request = new Request("http://atlas.test/api/workspace", {
      headers: {
        "X-Atlas-Tenant": "Writer A",
        "X-Atlas-Workspace": "Before Death"
      }
    });

    const workspace = tenantWorkspaceFromRequest(request, {
      root,
      explicitWorkspacePath
    });

    expect(workspace.tenantId).toBe("writer-a");
    expect(workspace.workspaceId).toBe("before-death");
    expect(workspace.workspacePath).toBe(join(root, "tenants", "writer-a", "workspaces", "before-death.json"));
  });
});
