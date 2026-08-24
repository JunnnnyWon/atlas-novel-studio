import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { writeWorkspacePatch } from "../../../lib/atlas-store";
import { setWorkspaceStorageForTests, type WorkspaceStorage, type WorkspaceStorageScope } from "../../../lib/atlas-storage";
import { GET, POST } from "./route";

const tempRoots: string[] = [];
const originalWorkspacePath = process.env.ATLAS_WORKSPACE_PATH;

async function withWorkspacePath() {
  const root = await mkdtemp(join(tmpdir(), "atlas-export-route-"));
  tempRoots.push(root);
  process.env.ATLAS_WORKSPACE_PATH = join(root, "workspace.json");
}

afterEach(async () => {
  process.env.ATLAS_WORKSPACE_PATH = originalWorkspacePath;
  setWorkspaceStorageForTests(undefined);
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("export API route", () => {
  it("exports persisted approved canon in the submission package", async () => {
    await withWorkspacePath();
    await writeWorkspacePatch(
      {
        sources: [],
        canonFacts: [
          {
            id: "fact-blue-pen",
            subject: "푸른 만년필",
            predicate: "connects-to",
            object: "재단 서고 출입 기록 위조",
            status: "confirmed",
            sourceId: "src-blue-pen",
            tags: ["푸른 만년필", "위조"]
          }
        ]
      },
      process.env.ATLAS_WORKSPACE_PATH
    );

    const response = await GET(new Request("http://atlas.test/api/export"));
    const exported = await response.json();

    expect(exported.content).toContain("확정 canon");
    expect(exported.content).toContain("푸른 만년필 connects-to 재단 서고 출입 기록 위조");
  });

  it("reads export workspace patches through the selected storage backend", async () => {
    const calls: Array<{ operation: "read"; scope?: WorkspaceStorageScope }> = [];
    const storage: WorkspaceStorage = {
      kind: "postgres",
      readWorkspacePatch: async (_workspacePath, scope) => {
        calls.push({ operation: "read", scope });
        return { sources: [], canonFacts: [] };
      },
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
      readAuditEvents: async () => []
    };
    setWorkspaceStorageForTests(storage);

    const response = await GET(
      new Request("http://atlas.test/api/export", {
        headers: {
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        }
      })
    );

    expect(response.status).toBe(200);
    expect(calls).toEqual([
      { operation: "read", scope: { tenantId: "writer-a", workspaceId: "novel-1" } }
    ]);
  });

  it("posts a writer-selected draft and receives a markdown contract", async () => {
    await withWorkspacePath();
    await writeWorkspacePatch(
      {
        sources: [],
        canonFacts: []
      },
      process.env.ATLAS_WORKSPACE_PATH
    );

    const response = await POST(
      new Request("http://atlas.test/api/export", {
        method: "POST",
        body: JSON.stringify({
          selectedDraft: "작가가 선택한 제출 샘플 원고"
        })
      })
    );
    const exported = await response.json();

    expect(exported.format).toBe("atlas.export.markdown.v1");
    expect(exported.content).toContain("작가가 선택한 제출 샘플 원고");
    expect(exported.contract.sections).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: "sample_manuscript",
        source: "writer_selected_draft",
        body: "작가가 선택한 제출 샘플 원고"
      })
    ]));
  });

  it("accepts a platform preset when posting a submission package", async () => {
    await withWorkspacePath();
    await writeWorkspacePatch({ sources: [], canonFacts: [] }, process.env.ATLAS_WORKSPACE_PATH);

    const response = await POST(
      new Request("http://atlas.test/api/export", {
        method: "POST",
        body: JSON.stringify({
          selectedDraft: "런칭용 1화 원고",
          platformPresetId: "serial-launch"
        })
      })
    );
    const exported = await response.json();

    expect(exported.contract.platformPreset).toMatchObject({
      id: "serial-launch",
      label: "연재 런칭용"
    });
    expect(exported.content).toContain("연재 런칭");
    expect(exported.content).toContain("1화 훅");
    expect(exported.content).toContain("런칭용 1화 원고");
  });

  it("returns a binary PDF when format=pdf is requested", async () => {
    await withWorkspacePath();
    await writeWorkspacePatch({ sources: [], canonFacts: [] }, process.env.ATLAS_WORKSPACE_PATH);

    const response = await GET(new Request("http://atlas.test/api/export?format=pdf"));
    const body = Buffer.from(await response.arrayBuffer());

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/pdf");
    expect(response.headers.get("Content-Disposition")).toContain("atlas-submission-package.pdf");
    expect(body.subarray(0, 8).toString("utf8")).toBe("%PDF-1.4");
  });

  it("returns a binary DOCX package when format=docx is requested", async () => {
    await withWorkspacePath();
    await writeWorkspacePatch({ sources: [], canonFacts: [] }, process.env.ATLAS_WORKSPACE_PATH);

    const response = await POST(
      new Request("http://atlas.test/api/export?format=docx", {
        method: "POST",
        body: JSON.stringify({
          selectedDraft: "작가 선택 DOCX 원고"
        })
      })
    );
    const body = Buffer.from(await response.arrayBuffer());

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    expect(response.headers.get("Content-Disposition")).toContain("atlas-submission-package.docx");
    expect(body.subarray(0, 2).toString("utf8")).toBe("PK");
    expect(body.toString("utf8")).toContain("작가 선택 DOCX 원고");
  });
});
