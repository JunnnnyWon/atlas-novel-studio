// Semantic embeddings: Upstage Solar Embedding 2 first, OpenAI as fallback.
// Keys come from process.env or the repo `env` files. When none are present,
// hasEmbeddings() is false and callers fall back to lexical retrieval.

import { readRepoEnv } from "./env-file";

const OPENAI_URL = "https://api.openai.com/v1/embeddings";
const UPSTAGE_URL = "https://api.upstage.ai/v1/embeddings";
const UPSTAGE_QUERY_MODEL = "solar-embedding-2-query";
const UPSTAGE_PASSAGE_MODEL = "solar-embedding-2-passage";
const UPSTAGE_FAMILY = "solar-embedding-2";
const OPENAI_DEFAULT_MODEL = "text-embedding-3-small";
const TIMEOUT_MS = Number(process.env.ATLAS2_EMBED_TIMEOUT_MS || 45000);
const BATCH = 32;
const MAX_CHARS = 8000;

export type EmbeddingRole = "query" | "passage";
export type EmbeddingProvider = "upstage" | "openai";

type EmbeddingConfig = {
  provider: EmbeddingProvider;
  key: string;
  family: string;
};

function embeddingConfig(): EmbeddingConfig | null {
  const forced = process.env.ATLAS2_EMBEDDING_PROVIDER?.trim().toLowerCase();
  const upstageKey = readRepoEnv("UPSTAGE_API_KEY");
  const openaiKey = readRepoEnv("OPENAI_API_KEY");
  const openaiModel = process.env.ATLAS2_EMBEDDING_MODEL?.trim() || OPENAI_DEFAULT_MODEL;

  if (forced === "openai" && openaiKey) {
    return { provider: "openai", key: openaiKey, family: openaiModel };
  }
  if (forced === "upstage" && upstageKey) {
    return { provider: "upstage", key: upstageKey, family: UPSTAGE_FAMILY };
  }
  if (upstageKey) return { provider: "upstage", key: upstageKey, family: UPSTAGE_FAMILY };
  if (openaiKey) return { provider: "openai", key: openaiKey, family: openaiModel };
  return null;
}

export const EMBEDDING_MODEL = embeddingConfig()?.family
  ?? process.env.ATLAS2_EMBEDDING_MODEL
  ?? OPENAI_DEFAULT_MODEL;

export function hasEmbeddings(): boolean {
  return Boolean(embeddingConfig());
}

function modelFor(config: EmbeddingConfig, role: EmbeddingRole): string {
  if (config.provider === "upstage") {
    return role === "query" ? UPSTAGE_QUERY_MODEL : UPSTAGE_PASSAGE_MODEL;
  }
  return config.family;
}

function endpointFor(config: EmbeddingConfig): string {
  return config.provider === "upstage" ? UPSTAGE_URL : OPENAI_URL;
}

/** Embed a batch of texts. Returns null on missing key / any failure. */
export async function embedTexts(
  texts: string[],
  role: EmbeddingRole = "passage",
): Promise<number[][] | null> {
  const config = embeddingConfig();
  if (!config) return null;
  if (texts.length === 0) return [];

  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += BATCH) {
    const chunk = texts.slice(i, i + BATCH).map((t) => (t.length > MAX_CHARS ? t.slice(0, MAX_CHARS) : t) || " ");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(endpointFor(config), {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.key}` },
        body: JSON.stringify({ model: modelFor(config, role), input: chunk }),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { data?: { index: number; embedding: number[] }[] };
      const rows = (data.data || []).slice().sort((a, b) => a.index - b.index).map((d) => d.embedding);
      if (rows.length !== chunk.length) return null;
      out.push(...rows);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
  return out;
}

export async function embedOne(text: string, role: EmbeddingRole = "query"): Promise<number[] | null> {
  const rows = await embedTexts([text], role);
  return rows ? rows[0] : null;
}

/** Cosine similarity. Unit-normalized vectors make this ~= dot product. */
export function cosine(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}
