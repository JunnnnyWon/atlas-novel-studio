export const ATLAS_HASH_EMBEDDING_MODEL = "atlas-hash-embedding-v1";
const DEFAULT_DIMENSIONS = 32;

export type AtlasEmbeddingProvider = {
  model: string;
  dimensions: number;
  embedText(value: string): number[] | Promise<number[]>;
};

function hashToken(token: string): number {
  let hash = 2166136261;
  for (let index = 0; index < token.length; index += 1) {
    hash ^= token.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function tokens(value: string): string[] {
  const normalized = value.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ");
  const rawTokens = normalized
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 1);
  const compact = normalized.replace(/\s+/g, "");
  const grams = Array.from({ length: Math.max(0, compact.length - 1) }, (_, index) =>
    compact.slice(index, index + 2)
  );

  return rawTokens.concat(grams);
}

export function embedTextForPgVector(value: string, dimensions = DEFAULT_DIMENSIONS): number[] {
  const vector = Array.from({ length: dimensions }, () => 0);
  tokens(value).forEach((token) => {
    const hash = hashToken(token);
    const index = hash % dimensions;
    const sign = hash & 1 ? 1 : -1;
    vector[index] += sign;
  });

  const magnitude = Math.sqrt(vector.reduce((sum, item) => sum + item * item, 0));
  if (magnitude === 0) {
    return vector;
  }

  return vector.map((item) => Number((item / magnitude).toFixed(6)));
}

export function createHashEmbeddingProvider(options: {
  dimensions?: number;
  model?: string;
} = {}): AtlasEmbeddingProvider {
  const dimensions = options.dimensions ?? DEFAULT_DIMENSIONS;
  return {
    model: options.model ?? ATLAS_HASH_EMBEDDING_MODEL,
    dimensions,
    embedText: (value) => embedTextForPgVector(value, dimensions)
  };
}

export async function embedTextWithProvider(provider: AtlasEmbeddingProvider, value: string): Promise<number[]> {
  const vector = await provider.embedText(value);
  if (!Array.isArray(vector) || vector.length !== provider.dimensions) {
    throw new Error(`Embedding provider ${provider.model} returned an invalid vector shape`);
  }

  return vector.map((item) => {
    if (!Number.isFinite(item)) {
      throw new Error(`Embedding provider ${provider.model} returned a non-finite vector value`);
    }
    return Number(item);
  });
}

export function toPgVectorLiteral(vector: number[]): string {
  return `[${vector.map((item) => Number(item.toFixed(6))).join(",")}]`;
}
