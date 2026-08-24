import { afterEach, describe, expect, it, vi } from "vitest";

const originalKey = process.env.OPENAI_API_KEY;
const originalModel = process.env.ATLAS2_EMBEDDING_MODEL;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = originalKey;
  if (originalModel === undefined) delete process.env.ATLAS2_EMBEDDING_MODEL;
  else process.env.ATLAS2_EMBEDDING_MODEL = originalModel;
});

describe("Atlas2 OpenAI embeddings", () => {
  it("uses the configured embedding model and preserves response order", async () => {
    process.env.OPENAI_API_KEY = "test-embedding-key";
    process.env.ATLAS2_EMBEDDING_MODEL = "text-embedding-test";
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      data: [
        { index: 1, embedding: [0, 1] },
        { index: 0, embedding: [1, 0] },
      ],
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const { EMBEDDING_MODEL, embedTexts, hasEmbeddings } = await import("./embeddings");
    const vectors = await embedTexts(["첫 문장", "둘째 문장"]);

    expect(hasEmbeddings()).toBe(true);
    expect(EMBEDDING_MODEL).toBe("text-embedding-test");
    expect(vectors).toEqual([[1, 0], [0, 1]]);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.openai.com/v1/embeddings");
    expect(init.headers).toMatchObject({ Authorization: "Bearer test-embedding-key" });
    expect(JSON.parse(String(init.body))).toEqual({
      model: "text-embedding-test",
      input: ["첫 문장", "둘째 문장"],
    });
  });

  it("returns null so retrieval can fall back when OpenAI rejects a request", async () => {
    process.env.OPENAI_API_KEY = "test-embedding-key";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("rate limited", { status: 429 })));

    const { embedOne } = await import("./embeddings");

    await expect(embedOne("검색 질문")).resolves.toBeNull();
  });

  it("returns null when the provider response is incomplete", async () => {
    process.env.OPENAI_API_KEY = "test-embedding-key";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      data: [{ index: 0, embedding: [1, 0] }],
    }), { status: 200 })));

    const { embedTexts } = await import("./embeddings");

    await expect(embedTexts(["하나", "둘"])).resolves.toBeNull();
  });
});
