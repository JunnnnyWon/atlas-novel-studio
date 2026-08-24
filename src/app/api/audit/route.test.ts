import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { appendAuditEvent } from "../../../lib/atlas-audit";
import { setWorkspaceStorageForTests, type WorkspaceStorage, type WorkspaceStorageScope } from "../../../lib/atlas-storage";
import { resolveTenantWorkspace } from "../../../lib/atlas-tenant";
import { GET } from "./route";

const tempRoots: string[] = [];
const originalWorkspacePath = process.env.ATLAS_WORKSPACE_PATH;
const originalWorkspaceRoot = process.env.ATLAS_WORKSPACE_ROOT;

async function withWorkspaceRoot() {
  const root = await mkdtemp(join(tmpdir(), "atlas-audit-route-"));
  tempRoots.push(root);
  process.env.ATLAS_WORKSPACE_ROOT = root;
  delete process.env.ATLAS_WORKSPACE_PATH;
  return root;
}

afterEach(async () => {
  process.env.ATLAS_WORKSPACE_PATH = originalWorkspacePath;
  process.env.ATLAS_WORKSPACE_ROOT = originalWorkspaceRoot;
  setWorkspaceStorageForTests(undefined);
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("audit API route", () => {
  it("returns audit events for the requested tenant workspace only", async () => {
    const root = await withWorkspaceRoot();
    const writerA = resolveTenantWorkspace({ root, tenantId: "Writer A", workspaceId: "Novel 1" });
    const writerB = resolveTenantWorkspace({ root, tenantId: "Writer B", workspaceId: "Novel 1" });
    await appendAuditEvent(
      {
        tenantId: writerA.tenantId,
        workspaceId: writerA.workspaceId,
        type: "workspace.saved",
        actor: "writer",
        payload: { sources: 1, canonFacts: 0 }
      },
      writerA.auditPath
    );
    await appendAuditEvent(
      {
        tenantId: writerB.tenantId,
        workspaceId: writerB.workspaceId,
        type: "workspace.saved",
        actor: "writer",
        payload: { sources: 1, canonFacts: 0 }
      },
      writerB.auditPath
    );

    const response = await GET(
      new Request("http://atlas.test/api/audit", {
        headers: {
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        }
      })
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.events).toHaveLength(1);
    expect(payload.events[0]).toMatchObject({ tenantId: "writer-a", workspaceId: "novel-1" });
  });

  it("reads audit events through the selected storage backend", async () => {
    const calls: Array<{ operation: "audit-read"; scope?: WorkspaceStorageScope }> = [];
    const storage: WorkspaceStorage = {
      kind: "postgres",
      readWorkspacePatch: async () => ({ sources: [], canonFacts: [] }),
      writeWorkspacePatch: async (patch) => patch,
      persistEvidenceSource: async () => ({ sources: [], canonFacts: [] }),
      persistCanonDecision: async () => ({ sources: [], canonFacts: [] }),
      appendAuditEvent: async (input) => ({
        at: input.at ?? "2026-07-05T00:00:00.000Z",
        tenantId: input.tenantId,
        workspaceId: input.workspaceId,
        type: input.type,
        actor: input.actor,
        payload: input.payload
      }),
      readAuditEvents: async (_auditPath, scope) => {
        calls.push({ operation: "audit-read", scope });
        return [
          {
            at: "2026-07-05T00:00:00.000Z",
            tenantId: "writer-a",
            workspaceId: "novel-1",
            type: "workspace.saved",
            actor: "writer",
            payload: { sources: 1, canonFacts: 0 }
          }
        ];
      }
    };
    setWorkspaceStorageForTests(storage);

    const response = await GET(
      new Request("http://atlas.test/api/audit", {
        headers: {
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        }
      })
    );
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.events).toHaveLength(1);
    expect(calls).toEqual([
      { operation: "audit-read", scope: { tenantId: "writer-a", workspaceId: "novel-1" } }
    ]);
  });
});
