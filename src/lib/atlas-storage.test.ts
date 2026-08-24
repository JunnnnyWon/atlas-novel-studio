import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { importSourceText } from "./atlas-engine";
import { createPostgresWorkspaceStorage, resolveWorkspaceStorage } from "./atlas-storage";

describe("resolveWorkspaceStorage", () => {
  it("uses the local file store when DATABASE_URL is absent", () => {
    const storage = resolveWorkspaceStorage({ env: {} });

    expect(storage.kind).toBe("file");
  });

  it("uses the postgres store when DATABASE_URL is configured", () => {
    const storage = resolveWorkspaceStorage({
      env: {
        DATABASE_URL: "postgres://atlas:test@localhost:5432/atlas"
      }
    });

    expect(storage.kind).toBe("postgres");
  });
});

describe("postgres workspace storage", () => {
  it("ships a migration for workspace patches and audit streams", async () => {
    const sql = await readFile(join(process.cwd(), "db", "migrations", "0001_atlas_storage.sql"), "utf8");

    expect(sql).toContain("CREATE TABLE IF NOT EXISTS atlas_workspaces");
    expect(sql).toContain("PRIMARY KEY (tenant_id, workspace_id)");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS atlas_audit_events");
    expect(sql).toContain("CREATE INDEX IF NOT EXISTS atlas_audit_events_workspace_created_idx");
  });

  it("reads a workspace patch from the selected tenant/workspace row", async () => {
    const queries: Array<{ text: string; values: unknown[] }> = [];
    const storage = createPostgresWorkspaceStorage({
      query: async (text, values = []) => {
        queries.push({ text, values });
        return {
          rows: [
            {
              patch: {
                sources: [{ id: "src-1", label: "메모", kind: "synopsis", text: "본문", tags: ["메모"] }],
                canonFacts: []
              }
            }
          ]
        };
      }
    });

    const patch = await storage.readWorkspacePatch("ignored.json", {
      tenantId: "writer-a",
      workspaceId: "work-a"
    });

    expect(patch.sources).toHaveLength(1);
    expect(patch.sources[0]?.label).toBe("메모");
    expect(queries[0]?.text).toContain("atlas_workspaces");
    expect(queries[0]?.values).toEqual(["writer-a", "work-a"]);
  });

  it("upserts workspace patches by tenant/workspace scope", async () => {
    const analysis = importSourceText({
      label: "작가 메모",
      text: "검은 반지는 재단 기록실 출입 권한이다."
    });
    const queries: Array<{ text: string; values: unknown[] }> = [];
    const storage = createPostgresWorkspaceStorage({
      query: async (text, values = []) => {
        queries.push({ text, values });
        return { rows: [{ patch: values[2] }] };
      }
    });

    const patch = await storage.writeWorkspacePatch(
      {
        sources: [analysis.source],
        canonFacts: []
      },
      "ignored.json",
      {
        tenantId: "writer-a",
        workspaceId: "work-a"
      }
    );

    expect(patch.sources[0]?.label).toBe("작가 메모");
    const upsertQuery = queries.find((entry) => entry.text.includes("ON CONFLICT"));
    expect(upsertQuery?.values[0]).toBe("writer-a");
    expect(upsertQuery?.values[1]).toBe("work-a");
    expect(upsertQuery?.values[2]).toMatchObject({ sources: [analysis.source], canonFacts: [] });
  });

  it("syncs PostgreSQL retrieval indexes when workspace patches are written", async () => {
    const analysis = importSourceText({
      label: "인덱스 메모",
      text: "검은 반지는 재단 기록실 출입 권한이다."
    });
    const fact = {
      id: "fact-ring-index",
      subject: "검은 반지",
      predicate: "connects-to",
      object: "재단 기록실 출입 권한",
      status: "confirmed" as const,
      sourceId: analysis.source.id,
      tags: ["검은 반지", "기록실"]
    };
    const queries: Array<{ text: string; values: unknown[] }> = [];
    const storage = createPostgresWorkspaceStorage({
      query: async (text, values = []) => {
        queries.push({ text, values });
        if (text.includes("INSERT INTO atlas_workspaces")) {
          return { rows: [{ patch: values[2] }] };
        }
        return { rows: [] };
      }
    });

    await storage.writeWorkspacePatch(
      {
        sources: [analysis.source],
        canonFacts: [fact]
      },
      "ignored.json",
      {
        tenantId: "writer-a",
        workspaceId: "work-a"
      }
    );

    const sourceIndexQuery = queries.find((entry) => entry.text.includes("INSERT INTO atlas_source_index"));
    const edgeQuery = queries.find((entry) => entry.text.includes("INSERT INTO atlas_canon_edges"));
    const deleteSourceQuery = queries.find((entry) => entry.text.includes("DELETE FROM atlas_source_index"));
    const deleteEdgeQuery = queries.find((entry) => entry.text.includes("DELETE FROM atlas_canon_edges"));

    expect(sourceIndexQuery?.values.slice(0, 6)).toEqual([
      "writer-a",
      "work-a",
      analysis.source.id,
      "인덱스 메모",
      analysis.source.kind,
      analysis.source.text
    ]);
    expect(sourceIndexQuery?.values[7]).toContain("검은 반지");
    expect(edgeQuery?.values.slice(0, 8)).toEqual([
      "writer-a",
      "work-a",
      "fact-ring-index",
      "검은 반지",
      "connects-to",
      "재단 기록실 출입 권한",
      analysis.source.id,
      "인덱스 메모"
    ]);
    expect(deleteSourceQuery?.values).toEqual(["writer-a", "work-a", [analysis.source.id]]);
    expect(deleteEdgeQuery?.values).toEqual(["writer-a", "work-a", ["fact-ring-index"]]);
  });

  it("syncs pgvector source embeddings when vector retrieval is enabled", async () => {
    const analysis = importSourceText({
      label: "벡터 메모",
      text: "검은 반지는 재단 기록실 출입 권한이다."
    });
    const queries: Array<{ text: string; values: unknown[] }> = [];
    const storage = createPostgresWorkspaceStorage({
      vectorMode: "pgvector",
      query: async (text, values = []) => {
        queries.push({ text, values });
        if (text.includes("INSERT INTO atlas_workspaces")) {
          return { rows: [{ patch: values[2] }] };
        }
        return { rows: [] };
      }
    } as Parameters<typeof createPostgresWorkspaceStorage>[0] & { vectorMode: "pgvector" });

    await storage.writeWorkspacePatch(
      {
        sources: [analysis.source],
        canonFacts: []
      },
      "ignored.json",
      {
        tenantId: "writer-a",
        workspaceId: "work-a"
      }
    );

    const vectorQuery = queries.find((entry) => entry.text.includes("INSERT INTO atlas_source_vectors"));

    expect(vectorQuery?.values.slice(0, 4)).toEqual([
      "writer-a",
      "work-a",
      analysis.source.id,
      expect.stringMatching(/^\[[\d., -]+\]$/)
    ]);
    expect(vectorQuery?.values[4]).toBe("atlas-hash-embedding-v1");
    expect(vectorQuery?.text).toContain("$4::vector");
  });

  it("uses an injected production embedding provider for pgvector source sync", async () => {
    const analysis = importSourceText({
      label: "프로덕션 임베딩 메모",
      text: "검은 반지는 재단 기록실 출입 권한이다."
    });
    const embeddedTexts: string[] = [];
    const queries: Array<{ text: string; values: unknown[] }> = [];
    const storage = createPostgresWorkspaceStorage({
      vectorMode: "pgvector",
      embeddingProvider: {
        model: "atlas-production-embedding-v1",
        dimensions: 3,
        embedText: async (text: string) => {
          embeddedTexts.push(text);
          return [0.1, 0.2, 0.3];
        }
      },
      query: async (text, values = []) => {
        queries.push({ text, values });
        if (text.includes("INSERT INTO atlas_workspaces")) {
          return { rows: [{ patch: values[2] }] };
        }
        return { rows: [] };
      }
    } as Parameters<typeof createPostgresWorkspaceStorage>[0] & {
      vectorMode: "pgvector";
      embeddingProvider: {
        model: string;
        dimensions: number;
        embedText(text: string): Promise<number[]>;
      };
    });

    await storage.writeWorkspacePatch(
      {
        sources: [analysis.source],
        canonFacts: []
      },
      "ignored.json",
      {
        tenantId: "writer-a",
        workspaceId: "work-a"
      }
    );

    const vectorQuery = queries.find((entry) => entry.text.includes("INSERT INTO atlas_source_vectors"));

    expect(embeddedTexts[0]).toContain("검은 반지");
    expect(vectorQuery?.values.slice(0, 5)).toEqual([
      "writer-a",
      "work-a",
      analysis.source.id,
      "[0.1,0.2,0.3]",
      "atlas-production-embedding-v1"
    ]);
  });

  it("returns the sanitized requested patch when a postgres upsert returns no row", async () => {
    const analysis = importSourceText({
      label: "rowless memo",
      text: "검은 반지는 재단 기록실 출입 권한이다."
    });
    const storage = createPostgresWorkspaceStorage({
      query: async () => ({ rows: [] })
    });

    const patch = await storage.writeWorkspacePatch(
      {
        sources: [analysis.source],
        canonFacts: []
      },
      "ignored.json",
      {
        tenantId: "writer-a",
        workspaceId: "work-a"
      }
    );

    expect(patch.sources[0]?.label).toBe("rowless memo");
  });

  it("marks postgres canon facts as needing revalidation when source text changes", async () => {
    const analysis = importSourceText({
      label: "검은 반지 메모",
      text: "검은 반지는 재단 기록실 출입 권한이다."
    });
    const fact = {
      id: "fact-ring",
      subject: "검은 반지",
      predicate: "connects-to",
      object: "재단 기록실 출입 권한",
      status: "confirmed" as const,
      sourceId: analysis.source.id,
      sourceSpanIds: analysis.candidates[0]?.sourceSpanIds,
      tags: ["검은 반지", "기록실"]
    };
    const changedSource = {
      ...analysis.source,
      text: "검은 반지는 단순 장식품이다.",
      spans: []
    };
    const queries: Array<{ text: string; values: unknown[] }> = [];
    const storage = createPostgresWorkspaceStorage({
      query: async (text, values = []) => {
        queries.push({ text, values });
        if (text.includes("SELECT patch")) {
          return { rows: [{ patch: { sources: [analysis.source], canonFacts: [fact] } }] };
        }
        if (text.includes("INSERT INTO atlas_workspaces")) {
          return { rows: [{ patch: values[2] }] };
        }
        return { rows: [] };
      }
    });

    const patch = await storage.writeWorkspacePatch(
      {
        sources: [changedSource],
        canonFacts: [fact]
      },
      "ignored.json",
      {
        tenantId: "writer-a",
        workspaceId: "work-a"
      }
    );

    expect(patch.canonFacts[0]).toMatchObject({
      id: "fact-ring",
      status: "needs_revalidation"
    });
    expect(queries.some((query) => query.text.includes("SELECT patch"))).toBe(true);
  });

  it("persists source evidence without duplicating repeated imports", async () => {
    const analysis = importSourceText({
      label: "중복 메모",
      text: "비 오는 날의 캠퍼스 정문은 늘 닫혀 있다."
    });
    let storedPatch = { sources: [], canonFacts: [] };
    const storage = createPostgresWorkspaceStorage({
      query: async (text, values = []) => {
        if (text.includes("SELECT patch")) {
          return { rows: [{ patch: storedPatch }] };
        }
        if (!text.includes("INSERT INTO atlas_workspaces")) {
          return { rows: [] };
        }
        storedPatch = values[2] as typeof storedPatch;
        return { rows: [{ patch: storedPatch }] };
      }
    });

    await storage.persistEvidenceSource(analysis.source, "ignored.json", {
      tenantId: "writer-a",
      workspaceId: "work-a"
    });
    await storage.persistEvidenceSource(analysis.source, "ignored.json", {
      tenantId: "writer-a",
      workspaceId: "work-a"
    });

    expect(storedPatch.sources).toHaveLength(1);
    expect(storedPatch.sources[0]).toMatchObject({ label: "중복 메모" });
  });

  it("appends and reads audit events from the selected tenant/workspace stream", async () => {
    const rows: Array<{ event: unknown }> = [];
    const queries: Array<{ text: string; values: unknown[] }> = [];
    const storage = createPostgresWorkspaceStorage({
      query: async (text, values = []) => {
        queries.push({ text, values });
        if (text.includes("INSERT INTO atlas_audit_events")) {
          rows.push({ event: values[2] });
          return { rows: [rows.at(-1)] };
        }
        return { rows };
      }
    });

    await storage.appendAuditEvent(
      {
        at: "2026-07-05T00:00:00.000Z",
        tenantId: "writer-a",
        workspaceId: "work-a",
        type: "source.imported",
        actor: "writer",
        payload: { sourceId: "src-1", textLength: 12 }
      },
      "ignored.jsonl",
      {
        tenantId: "writer-a",
        workspaceId: "work-a"
      }
    );
    const events = await storage.readAuditEvents("ignored.jsonl", {
      tenantId: "writer-a",
      workspaceId: "work-a"
    });

    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toEqual({ sourceId: "src-1", textLength: 12 });
    expect(queries[0]?.values.slice(0, 2)).toEqual(["writer-a", "work-a"]);
    expect(queries[1]?.values).toEqual(["writer-a", "work-a"]);
  });
});
