import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readAuditEvents } from "../../../lib/atlas-audit";
import { setWorkspaceStorageForTests } from "../../../lib/atlas-storage";
import { resolveTenantWorkspace } from "../../../lib/atlas-tenant";
import { POST } from "./route";

const tempRoots: string[] = [];
const originalWorkspacePath = process.env.ATLAS_WORKSPACE_PATH;
const originalWorkspaceRoot = process.env.ATLAS_WORKSPACE_ROOT;

async function withWorkspaceRoot() {
  const root = await mkdtemp(join(tmpdir(), "atlas-feedback-route-"));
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

describe("feedback API route", () => {
  it("records redacted beta feedback metadata without storing manuscript text", async () => {
    const root = await withWorkspaceRoot();
    const response = await POST(
      new Request("http://atlas.test/api/feedback", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({
          category: "bug",
          area: "context",
          severity: "high",
          message: "컨텍스트 답변에 비밀 원고 문장: 달빛 아래 금고가 열린다 라는 문장이 그대로 보입니다.",
          contactEmail: "writer@example.com"
        })
      })
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      ok: true,
      feedback: {
        category: "bug",
        area: "context",
        severity: "high",
        messageLength: expect.any(Number),
        contactProvided: true
      }
    });

    const workspace = resolveTenantWorkspace({ root, tenantId: "Writer A", workspaceId: "Novel 1" });
    const events = await readAuditEvents(workspace.auditPath);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      tenantId: "writer-a",
      workspaceId: "novel-1",
      type: "feedback.submitted",
      actor: "writer",
      payload: {
        category: "bug",
        area: "context",
        severity: "high",
        contactProvided: true
      }
    });
    expect(JSON.stringify(events)).not.toContain("달빛 아래 금고가 열린다");
    expect(JSON.stringify(events)).not.toContain("writer@example.com");
  });

  it("rejects invalid feedback categories before writing audit events", async () => {
    const root = await withWorkspaceRoot();
    const response = await POST(
      new Request("http://atlas.test/api/feedback", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({
          category: "manuscript",
          message: "원고 본문을 여기 넣지 않는다."
        })
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "valid feedback category is required"
    });

    const workspace = resolveTenantWorkspace({ root, tenantId: "Writer A", workspaceId: "Novel 1" });
    await expect(readAuditEvents(workspace.auditPath)).resolves.toEqual([]);
  });
});
