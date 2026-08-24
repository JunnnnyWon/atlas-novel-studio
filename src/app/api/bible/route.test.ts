import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { writeWorkspacePatch } from "../../../lib/atlas-store";
import { setWorkspaceStorageForTests, type WorkspaceStorage, type WorkspaceStorageScope } from "../../../lib/atlas-storage";
import { GET } from "./route";

const tempRoots: string[] = [];
const originalWorkspacePath = process.env.ATLAS_WORKSPACE_PATH;

async function withWorkspacePath() {
  const root = await mkdtemp(join(tmpdir(), "atlas-bible-route-"));
  tempRoots.push(root);
  process.env.ATLAS_WORKSPACE_PATH = join(root, "workspace.json");
}

afterEach(async () => {
  process.env.ATLAS_WORKSPACE_PATH = originalWorkspacePath;
  setWorkspaceStorageForTests(undefined);
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("story bible API route", () => {
  it("returns a workspace-aware Story Bible with approved canon and source evidence", async () => {
    await withWorkspacePath();
    await writeWorkspacePatch(
      {
        sources: [
          {
            id: "src-window",
            label: "7화 창가 메모",
            kind: "episode",
            text: "7화에서 강서준은 윤도현에게 창가 쪽 단서를 보여주지만 회귀 사실은 아직 알지 못한다.",
            tags: ["7화", "강서준", "윤도현", "창가"]
          }
        ],
        canonFacts: [
          {
            id: "fact-window-relationship",
            subject: "윤도현과 강서준",
            predicate: "relationship-state",
            object: "7화 기준 의심보다 보호가 한 단계 앞선다",
            status: "confirmed",
            sourceId: "src-window",
            tags: ["관계", "감정선", "보호"]
          }
        ]
      },
      process.env.ATLAS_WORKSPACE_PATH
    );

    const response = await GET(new Request("http://atlas.test/api/bible"));
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.workspace).toMatchObject({
      tenantId: "demo",
      workspaceId: "default",
      sources: 1,
      canonFacts: 1
    });
    expect(payload.bible.overview.title).toBe("새 작품");
    expect(payload.bible.relationshipStates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          subject: "윤도현과 강서준",
          object: "7화 기준 의심보다 보호가 한 단계 앞선다"
        })
      ])
    );
    expect(payload.bible.sourceLedger).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sourceId: "src-window",
          label: "7화 창가 메모",
          canonCount: 1
        })
      ])
    );
  });

  it("reads Story Bible workspace patches through the selected storage backend", async () => {
    const calls: Array<{ operation: "read"; scope?: WorkspaceStorageScope }> = [];
    const storage: WorkspaceStorage = {
      kind: "postgres",
      readWorkspacePatch: async (_workspacePath, scope) => {
        calls.push({ operation: "read", scope });
        return {
          sources: [
            {
              id: "src-storage-bible",
              label: "저장소 바이블 메모",
              kind: "synopsis",
              text: "강서준은 사건 당일 밤 11시부터 12시까지 알리바이가 비어 있다.",
              tags: ["강서준", "알리바이"]
            }
          ],
          canonFacts: []
        };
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
      new Request("http://atlas.test/api/bible", {
        headers: {
          "X-Atlas-Tenant": "Writer A",
          "X-Atlas-Workspace": "Novel 1"
        }
      })
    );
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload.workspace).toMatchObject({
      tenantId: "writer-a",
      workspaceId: "novel-1",
      sources: 1,
      canonFacts: 0
    });
    expect(calls).toEqual([
      { operation: "read", scope: { tenantId: "writer-a", workspaceId: "novel-1" } }
    ]);
  });
});
