import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { editCanonCandidate, importSourceText, mergeCanonCandidates } from "../../../lib/atlas-engine";
import { readAuditEvents } from "../../../lib/atlas-audit";
import { readWorkspacePatch } from "../../../lib/atlas-store";
import { setWorkspaceStorageForTests, type WorkspaceStorage, type WorkspaceStorageScope } from "../../../lib/atlas-storage";
import { resolveTenantWorkspace } from "../../../lib/atlas-tenant";
import { POST } from "./route";

const tempRoots: string[] = [];
const originalWorkspacePath = process.env.ATLAS_WORKSPACE_PATH;
const originalWorkspaceRoot = process.env.ATLAS_WORKSPACE_ROOT;

async function withWorkspacePath() {
  const root = await mkdtemp(join(tmpdir(), "atlas-canon-route-"));
  tempRoots.push(root);
  process.env.ATLAS_WORKSPACE_PATH = join(root, "workspace.json");
}

async function withWorkspaceRoot() {
  const root = await mkdtemp(join(tmpdir(), "atlas-canon-route-tenants-"));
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

describe("canon API route", () => {
  it("persists approved canon when persist is requested", async () => {
    await withWorkspacePath();
    const analysis = importSourceText({
      label: "route canon memo",
      text: "강서준은 6화까지 회귀 사실을 모른다."
    });
    const candidate = analysis.candidates[0];
    expect(candidate).toBeDefined();

    const response = await POST(
      new Request("http://atlas.test/api/canon", {
        method: "POST",
        body: JSON.stringify({
          source: analysis.source,
          candidate,
          decision: "approve",
          persist: true
        })
      })
    );
    expect(response.status).toBe(200);

    const persisted = await readWorkspacePatch(process.env.ATLAS_WORKSPACE_PATH);
    expect(persisted.sources[0]?.label).toBe("route canon memo");
    expect(persisted.canonFacts[0]?.subject).toBe("강서준");
  });

  it("records persisted canon decisions as redacted audit events", async () => {
    const root = await withWorkspaceRoot();
    const analysis = importSourceText({
      label: "route canon memo",
      text: "강서준은 6화까지 회귀 사실을 모른다."
    });
    const candidate = analysis.candidates[0];
    expect(candidate).toBeDefined();

    const response = await POST(
      new Request("http://atlas.test/api/canon", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({
          source: analysis.source,
          candidate,
          decision: "approve",
          persist: true
        })
      })
    );
    expect(response.status).toBe(200);

    const workspace = resolveTenantWorkspace({ root, tenantId: "Writer A", workspaceId: "Novel 1" });
    const events = await readAuditEvents(workspace.auditPath);
    expect(events[0]).toMatchObject({
      tenantId: "writer-a",
      workspaceId: "novel-1",
      type: "canon.approved",
      actor: "writer",
      payload: {
        candidateId: candidate?.id,
        subject: "강서준",
        sourceSpanIds: candidate?.sourceSpanIds,
        confidence: candidate?.confidence,
        sourceId: analysis.source.id
      }
    });
    expect(JSON.stringify(events)).not.toContain("6화까지 회귀 사실을 모른다.");
  });

  it("records edited and merged candidate audit events before final canon decisions", async () => {
    const root = await withWorkspaceRoot();
    const first = importSourceText({
      label: "first memo",
      text: "인물 아린은 기억을 잃은 마법사다."
    });
    const second = importSourceText({
      label: "second memo",
      text: "장소 은빛 도서관은 마법 계약이 보관되는 곳이다."
    });
    const edited = editCanonCandidate(first.candidates[0]!, { object: "기억을 숨긴 궁정 마법사" });
    const merged = mergeCanonCandidates(edited, second.candidates[0]!);

    const response = await POST(
      new Request("http://atlas.test/api/canon", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({
          source: first.source,
          candidate: merged,
          decision: "approve",
          persist: true
        })
      })
    );
    expect(response.status).toBe(200);

    const workspace = resolveTenantWorkspace({ root, tenantId: "Writer A", workspaceId: "Novel 1" });
    const events = await readAuditEvents(workspace.auditPath);
    expect(events.map((event) => event.type)).toEqual([
      "canon.candidate.edited",
      "canon.candidate.merged",
      "canon.approved"
    ]);
    expect(events[0].payload).toMatchObject({
      candidateId: edited.id,
      fromCandidateIds: [first.candidates[0]!.id]
    });
    expect(events[1].payload).toMatchObject({
      candidateId: merged.id,
      fromCandidateIds: [edited.id, second.candidates[0]!.id]
    });
    expect(JSON.stringify(events)).not.toContain("기억을 잃은 마법사");
    expect(JSON.stringify(events)).not.toContain("마법 계약이 보관되는 곳");
  });

  it("persists canon decisions through the selected storage backend", async () => {
    const calls: Array<{ operation: "canon" | "audit"; scope?: WorkspaceStorageScope }> = [];
    const analysis = importSourceText({
      label: "storage canon memo",
      text: "강서준은 6화까지 회귀 사실을 모른다."
    });
    const candidate = analysis.candidates[0];
    expect(candidate).toBeDefined();
    const storage: WorkspaceStorage = {
      kind: "postgres",
      readWorkspacePatch: async () => ({ sources: [], canonFacts: [] }),
      writeWorkspacePatch: async (patch) => patch,
      persistEvidenceSource: async () => ({ sources: [], canonFacts: [] }),
      persistCanonDecision: async (_input, _workspacePath, scope) => {
        calls.push({ operation: "canon", scope });
        return { sources: [analysis.source], canonFacts: [] };
      },
      appendAuditEvent: async (input, _auditPath, scope) => {
        calls.push({ operation: "audit", scope });
        return {
          at: input.at ?? "2026-07-05T00:00:00.000Z",
          tenantId: input.tenantId,
          workspaceId: input.workspaceId,
          type: input.type,
          actor: input.actor,
          payload: input.payload
        };
      },
      readAuditEvents: async () => []
    };
    setWorkspaceStorageForTests(storage);

    const response = await POST(
      new Request("http://atlas.test/api/canon", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({
          source: analysis.source,
          candidate,
          decision: "approve",
          persist: true
        })
      })
    );

    expect(response.status).toBe(200);
    expect(calls).toEqual([
      { operation: "canon", scope: { tenantId: "writer-a", workspaceId: "novel-1" } },
      { operation: "audit", scope: { tenantId: "writer-a", workspaceId: "novel-1" } }
    ]);
  });

  it("rejects malformed canon candidates before storage and audit writes", async () => {
    setWorkspaceStorageForTests({
      kind: "postgres",
      readWorkspacePatch: async () => ({ sources: [], canonFacts: [] }),
      writeWorkspacePatch: async (patch) => patch,
      persistEvidenceSource: async () => ({ sources: [], canonFacts: [] }),
      persistCanonDecision: async () => {
        throw new Error("storage should not persist malformed canon candidates");
      },
      appendAuditEvent: async () => {
        throw new Error("audit should not run for malformed canon candidates");
      },
      readAuditEvents: async () => []
    });

    const response = await POST(
      new Request("http://atlas.test/api/canon", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({
          candidate: {
            id: "",
            subject: "",
            predicate: "connects-to",
            object: "기록실",
            sourceId: "src-1",
            evidence: "검은 반지는 기록실과 연결된다.",
            tags: []
          },
          decision: "approve",
          persist: true
        })
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "valid canon candidate is required"
    });
  });

  it("rejects unsupported canon decisions before storage and audit writes", async () => {
    const analysis = importSourceText({
      label: "decision validation memo",
      text: "강서준은 6화까지 회귀 사실을 모른다."
    });
    const candidate = analysis.candidates[0];
    expect(candidate).toBeDefined();
    setWorkspaceStorageForTests({
      kind: "postgres",
      readWorkspacePatch: async () => ({ sources: [], canonFacts: [] }),
      writeWorkspacePatch: async (patch) => patch,
      persistEvidenceSource: async () => ({ sources: [], canonFacts: [] }),
      persistCanonDecision: async () => {
        throw new Error("storage should not persist unsupported canon decisions");
      },
      appendAuditEvent: async () => {
        throw new Error("audit should not run for unsupported canon decisions");
      },
      readAuditEvents: async () => []
    });

    const response = await POST(
      new Request("http://atlas.test/api/canon", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        },
        body: JSON.stringify({
          source: analysis.source,
          candidate,
          decision: "maybe",
          persist: true
        })
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "decision must be approve or reject"
    });
  });
});
