// OpenAI embeddings (text-embedding-3-small) with an honest lexical fallback.
// Reads OPENAI_API_KEY from process.env or the repo `env` file, same as the
// DeepSeek client. When no key is present, hasEmbeddings() is false and callers
// fall back to lexical retrieval — the app keeps working with zero config.

import { readFileSync } from "node:fs";
import { join } from "node:path";

const OPENAI_URL = "https://api.openai.com/v1/embeddings";
export const EMBEDDING_MODEL = process.env.ATLAS2_EMBEDDING_MODEL || "text-embedding-3-small";
const TIMEOUT_MS = Number(process.env.ATLAS2_EMBED_TIMEOUT_MS || 45000);
const BATCH = 256; // OpenAI accepts arrays; keep requests bounded
const MAX_CHARS = 8000; // guard against the 8191-token input cap

let cachedKey: string | null | undefined;

function readEnvFileKey(): string | null {
  for (const rel of ["env", "../env", ".env.local"]) {
    try {
      const raw = readFileSync(join(process.cwd(), rel), "utf8");
      for (const line of raw.split(/\r?\n/)) {
        const m = line.match(/^\s*(?:export\s+)?OPENAI_API_KEY\s*=\s*(.+?)\s*$/);
        if (m) return m[1].replace(/^["']|["']$/g, "");
      }
    } catch {
      // not present; keep looking
    }
  }
  return null;
}

export function getEmbedKey(): string | null {
  if (cachedKey !== undefined) return cachedKey;
  cachedKey = process.env.OPENAI_API_KEY?.trim() || readEnvFileKey();
  return cachedKey;
}

export function hasEmbeddings(): boolean {
  return Boolean(getEmbedKey());
}

/** Embed a batch of texts. Returns null on missing key / any failure. */
export async function embedTexts(texts: string[]): Promise<number[][] | null> {
  const key = getEmbedKey();
  if (!key) return null;
  if (texts.length === 0) return [];

  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += BATCH) {
    const chunk = texts.slice(i, i + BATCH).map((t) => (t.length > MAX_CHARS ? t.slice(0, MAX_CHARS) : t) || " ");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(OPENAI_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model: EMBEDDING_MODEL, input: chunk }),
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

export async function embedOne(text: string): Promise<number[] | null> {
  const rows = await embedTexts([text]);
  return rows ? rows[0] : null;
}

/** Cosine similarity. OpenAI vectors are unit-normalized, so this ~= dot product. */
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
