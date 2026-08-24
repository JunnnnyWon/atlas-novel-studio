import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readAuditEvents } from "../../../lib/atlas-audit";
import { resolveTenantWorkspace } from "../../../lib/atlas-tenant";
import { GET, PUT } from "./route";

const tempRoots: string[] = [];
const originalWorkspacePath = process.env.ATLAS_WORKSPACE_PATH;
const originalWorkspaceRoot = process.env.ATLAS_WORKSPACE_ROOT;

async function withWorkspaceRoot() {
  const root = await mkdtemp(join(tmpdir(), "atlas-workspace-tenants-"));
  tempRoots.push(root);
  process.env.ATLAS_WORKSPACE_ROOT = root;
  delete process.env.ATLAS_WORKSPACE_PATH;
  return root;
}

function requestFor(tenant: string, workspace: string, body?: unknown) {
  return new Request("http://atlas.test/api/workspace", {
    method: body ? "PUT" : "GET",
    headers: {
      "Content-Type": "application/json",
      "X-Atlas-Tenant": tenant,
      "X-Atlas-Workspace": workspace
    },
    body: body ? JSON.stringify(body) : undefined
  });
}

afterEach(async () => {
  process.env.ATLAS_WORKSPACE_PATH = originalWorkspacePath;
  process.env.ATLAS_WORKSPACE_ROOT = originalWorkspaceRoot;
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("workspace API tenant isolation", () => {
  it("keeps workspace patches isolated by tenant and workspace headers", async () => {
    await withWorkspaceRoot();
    const writerAPatch = {
      sources: [
        {
          id: "src-writer-a",
          label: "A 작가 메모",
          kind: "synopsis",
          text: "도현은 1화에서 회귀한다.",
          tags: ["도현", "회귀"]
        }
      ],
      canonFacts: []
    };
    const writerBPatch = {
      sources: [
        {
          id: "src-writer-b",
          label: "B 작가 메모",
          kind: "synopsis",
          text: "서준은 검은 반지를 숨긴다.",
          tags: ["서준", "검은 반지"]
        }
      ],
      canonFacts: []
    };

    expect((await PUT(requestFor("Writer A", "Novel 1", writerAPatch))).status).toBe(200);
    expect((await PUT(requestFor("Writer B", "Novel 1", writerBPatch))).status).toBe(200);

    await expect((await GET(requestFor("Writer A", "Novel 1"))).json()).resolves.toEqual(writerAPatch);
    await expect((await GET(requestFor("Writer B", "Novel 1"))).json()).resolves.toEqual(writerBPatch);
  });

  it("records workspace save events without manuscript text leakage", async () => {
    const root = await withWorkspaceRoot();
    const patch = {
      sources: [
        {
          id: "src-sensitive",
          label: "민감 원고",
          kind: "episode",
          text: "원문 전체는 감사 로그에 남으면 안 된다.",
          tags: ["감사"]
        }
      ],
      canonFacts: []
    };

    expect((await PUT(requestFor("Writer A", "Novel 1", patch))).status).toBe(200);

    const workspace = resolveTenantWorkspace({
      root,
      tenantId: "Writer A",
      workspaceId: "Novel 1"
    });
    const events = await readAuditEvents(workspace.auditPath);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      tenantId: "writer-a",
      workspaceId: "novel-1",
      type: "workspace.saved",
      actor: "writer",
      payload: { sources: 1, canonFacts: 0 }
    });
    expect(JSON.stringify(events)).not.toContain("원문 전체는 감사 로그에 남으면 안 된다.");
  });
});
