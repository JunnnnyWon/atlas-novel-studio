import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AtlasProject } from "./atlas-data";
import { buildContextPacket } from "./atlas-engine";
import {
  createPostgresContextRetriever,
  resolveContextRetriever,
  setContextRetrieverForTests
} from "./atlas-retrieval";

const retrievalProject: AtlasProject = {
  title: "검색 테스트",
  genre: "BL 미스터리",
  positioning: "retrieval test",
  logline: "검은 반지와 기록실 단서를 찾는다.",
  target: "단서 추적 독자",
  characters: [],
  sources: [
    {
      id: "src-local",
      label: "로컬 단서",
      kind: "clue",
      text: "검은 반지는 재단 기록실 출입 권한이다.",
      tags: ["검은 반지", "기록실"]
    }
  ],
  canonFacts: [
    {
      id: "fact-local",
      subject: "검은 반지",
      predicate: "connects-to",
      object: "재단 기록실",
      status: "confirmed",
      sourceId: "src-local",
      tags: ["검은 반지", "기록실"]
    }
  ],
  episodeBeats: [],
  foreshadowing: [],
  readerComments: []
};

describe("atlas context retrieval port", () => {
  it("uses local retrieval unless postgres retrieval mode is configured", () => {
    expect(resolveContextRetriever({ env: {} }).kind).toBe("local");
    expect(resolveContextRetriever({ env: { ATLAS_RETRIEVAL_MODE: "postgres" } }).kind).toBe("postgres");
  });

  it("lets context packets use an injected retrieval result", () => {
    const packet = buildContextPacket("검은 반지", retrievalProject, {
      sources: [
        {
          sourceId: "src-indexed",
          label: "Postgres indexed source",
          reason: "postgres fts match",
          score: 42,
          text: "검은 반지는 재단 기록실 출입 권한이다.",
          retrievalMethods: ["exact", "graph"]
        }
      ],
      trace: [
        {
          method: "exact",
          sourceId: "src-indexed",
          score: 42,
          reason: "postgres fts match"
        }
      ]
    });

    expect(packet.includedSources[0]).toMatchObject({
      sourceId: "src-indexed",
      retrievalMethods: ["exact", "graph"]
    });
    expect(packet.retrievalTrace[0]?.reason).toBe("postgres fts match");
  });

  it("retrieves indexed sources and graph-expanded sources through PostgreSQL queries", async () => {
    const queries: Array<{ text: string; values: unknown[] }> = [];
    const retriever = createPostgresContextRetriever({
      query: async (text, values = []) => {
        queries.push({ text, values });
        if (text.includes("atlas_source_index")) {
          return {
            rows: [
              {
                source_id: "src-ring",
                label: "검은 반지 단서",
                text: "검은 반지는 재단 기록실 출입 권한이다.",
                score: 55,
                reason: "postgres fts/vector match",
                retrieval_methods: ["exact", "vector"]
              }
            ]
          };
        }
        return {
          rows: [
            {
              source_id: "src-archive",
              label: "재단 기록실 단서",
              text: "재단 기록실에는 사건 당일 출입 로그가 남아 있다.",
              score: 37,
              reason: "postgres graph path: 검은 반지 -> 재단 기록실",
              retrieval_methods: ["graph"]
            }
          ]
        };
      }
    });

    const result = await retriever.retrieve({
      query: "검은 반지는 무엇과 연결되는가?",
      project: retrievalProject,
      scope: { tenantId: "writer-a", workspaceId: "novel-1" }
    });

    expect(result.sources.map((source) => source.sourceId)).toEqual(["src-ring", "src-archive"]);
    expect(result.sources[0]?.retrievalMethods).toEqual(["exact", "vector"]);
    expect(result.sources[1]?.retrievalMethods).toEqual(["graph"]);
    expect(queries[0]?.text).toContain("atlas_source_index");
    expect(queries[1]?.text).toContain("atlas_canon_edges");
    expect(queries[0]?.text).toContain("regexp_split_to_array");
    expect(queries[1]?.text).toContain("regexp_split_to_array");
    expect(queries[0]?.values.slice(0, 3)).toEqual(["writer-a", "novel-1", "검은 반지는 무엇과 연결되는가?"]);
  });

  it("merges pgvector semantic source matches when vector retrieval is enabled", async () => {
    const queries: Array<{ text: string; values: unknown[] }> = [];
    const retriever = createPostgresContextRetriever({
      vectorMode: "pgvector",
      query: async (text, values = []) => {
        queries.push({ text, values });
        if (text.includes("atlas_source_vectors")) {
          return {
            rows: [
              {
                source_id: "src-semantic",
                label: "의미 기반 단서",
                text: "재단 출입 권한은 손가락에 남은 금속 자국으로 암시된다.",
                score: 72,
                reason: "pgvector semantic match",
                retrieval_methods: ["vector"]
              }
            ]
          };
        }
        return { rows: [] };
      }
    } as Parameters<typeof createPostgresContextRetriever>[0] & { vectorMode: "pgvector" });

    const result = await retriever.retrieve({
      query: "반지와 출입 권한의 의미적 연결",
      project: retrievalProject,
      scope: { tenantId: "writer-a", workspaceId: "novel-1" }
    });

    const vectorQuery = queries.find((entry) => entry.text.includes("atlas_source_vectors"));
    expect(vectorQuery?.text).toContain("<=> $3::vector");
    expect(vectorQuery?.values.slice(0, 2)).toEqual(["writer-a", "novel-1"]);
    expect(String(vectorQuery?.values[2])).toMatch(/^\[[\d., -]+\]$/);
    expect(result.sources).toEqual([
      {
        sourceId: "src-semantic",
        label: "의미 기반 단서",
        reason: "pgvector semantic match",
        score: 72,
        text: "재단 출입 권한은 손가락에 남은 금속 자국으로 암시된다.",
        retrievalMethods: ["vector"]
      }
    ]);
  });

  it("uses an injected production embedding provider for pgvector query retrieval", async () => {
    const embeddedQueries: string[] = [];
    const queries: Array<{ text: string; values: unknown[] }> = [];
    const retriever = createPostgresContextRetriever({
      vectorMode: "pgvector",
      embeddingProvider: {
        model: "atlas-production-embedding-v1",
        dimensions: 3,
        embedText: async (text: string) => {
          embeddedQueries.push(text);
          return [0.3, 0.2, 0.1];
        }
      },
      query: async (text, values = []) => {
        queries.push({ text, values });
        return { rows: [] };
      }
    } as Parameters<typeof createPostgresContextRetriever>[0] & {
      vectorMode: "pgvector";
      embeddingProvider: {
        model: string;
        dimensions: number;
        embedText(text: string): Promise<number[]>;
      };
    });

    await retriever.retrieve({
      query: "반지와 기록실 의미 검색",
      project: retrievalProject,
      scope: { tenantId: "writer-a", workspaceId: "novel-1" }
    });

    const vectorQuery = queries.find((entry) => entry.text.includes("atlas_source_vectors"));
    expect(embeddedQueries).toEqual(["반지와 기록실 의미 검색"]);
    expect(vectorQuery?.values[2]).toBe("[0.3,0.2,0.1]");
  });

  it("ships a PostgreSQL retrieval migration", async () => {
    const sql = await readFile(join(process.cwd(), "db", "migrations", "0002_atlas_retrieval.sql"), "utf8");

    expect(sql).toContain("CREATE TABLE IF NOT EXISTS atlas_source_index");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS atlas_canon_edges");
    expect(sql).toContain("CREATE INDEX IF NOT EXISTS atlas_source_index_search_idx");
    expect(sql).toContain("CREATE INDEX IF NOT EXISTS atlas_canon_edges_subject_idx");
  });

  it("ships an optional pgvector retrieval migration", async () => {
    const migrationPath = join(process.cwd(), "db", "migrations", "0005_atlas_pgvector.sql");
    const exists = await access(migrationPath)
      .then(() => true)
      .catch(() => false);

    expect(exists).toBe(true);
    const sql = await readFile(migrationPath, "utf8");

    expect(sql).toContain("CREATE EXTENSION IF NOT EXISTS vector");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS atlas_source_vectors");
    expect(sql).toContain("embedding vector(32)");
    expect(sql).toContain("USING hnsw");
  });
});

describe("context retriever test override", () => {
  it("supports route-level retriever injection", async () => {
    setContextRetrieverForTests({
      kind: "local",
      retrieve: async () => ({ sources: [], trace: [] })
    });

    expect(resolveContextRetriever().kind).toBe("local");
    setContextRetrieverForTests(undefined);
  });
});
