// Lightweight retrieval over source spans and approved canon.
// Honest about what it is: lexical token + character-bigram overlap
// (a real embedding provider can be swapped in later).

import { preferredCanonForAsk } from "./ask-scope";
import { freshApprovedCanon, retrievalSources, visibleChapters } from "./source-lifecycle";
import type { CanonCandidate, Project, SourceSpan } from "./types";
import { cosine, EMBEDDING_MODEL, embedOne, embedTexts, hasEmbeddings } from "./embeddings";
import { loadVectors, saveVectors, type VecStore } from "./store";
import { shortHash } from "./text";

const STOP = new Set([
  "그리고", "그러나", "하지만", "그래서", "그런", "이런", "저런", "그의", "그녀",
  "the", "a", "an", "and", "or", "but", "of", "to", "in", "is", "was",
]);

export function tokenize(value: string): string[] {
  const normalized = value.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ");
  const words = normalized
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 1 && !STOP.has(t));
  const compact = normalized.replace(/\s+/g, "");
  const bigrams: string[] = [];
  for (let i = 0; i < compact.length - 1; i += 1) bigrams.push(compact.slice(i, i + 2));
  return words.concat(bigrams);
}

function score(queryTokens: Set<string>, text: string): number {
  const tokens = tokenize(text);
  if (tokens.length === 0) return 0;
  let hits = 0;
  const seen = new Set<string>();
  for (const t of tokens) {
    if (queryTokens.has(t) && !seen.has(t)) {
      hits += 1;
      seen.add(t);
    }
  }
  // Normalize by query size so short spans aren't unfairly penalized.
  return hits / Math.sqrt(queryTokens.size + 1);
}

export type SpanHit = { span: SourceSpan; score: number; sourceLabel: string };

export function retrieveSpans(project: Project, query: string, k = 6): SpanHit[] {
  const queryTokens = new Set(tokenize(query));
  const sources = retrievalSources(project);
  const labelById = new Map(sources.map((s) => [s.id, s.label]));
  const hits: SpanHit[] = [];
  for (const source of sources) {
    for (const span of source.spans) {
      const s = score(queryTokens, span.text);
      if (s > 0) hits.push({ span, score: s, sourceLabel: labelById.get(source.id) || source.label });
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, k);
}

export type CanonHit = { canon: CanonCandidate; score: number };

function throughOrderOf(project: Project): number | undefined {
  const orders = visibleChapters(project).map((chapter) => chapter.order);
  if (orders.length === 0) return undefined;
  return Math.max(...orders);
}

function preferredCanonIds(project: Project, query: string): Set<string> {
  return new Set(preferredCanonForAsk(project, throughOrderOf(project), query).map((candidate) => candidate.id));
}

export function retrieveCanon(project: Project, query: string, k = 6): CanonHit[] {
  const queryTokens = new Set(tokenize(query));
  const preferred = preferredCanonIds(project, query);
  return freshApprovedCanon(project)
    .map((canon) => ({
      canon,
      score: score(queryTokens, `${canon.title} ${canon.statement} ${canon.detail ?? ""} ${canon.tags.join(" ")}`)
        + (preferred.has(canon.id) ? 1 : 0),
    }))
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}

// --- Hybrid retrieval (semantic embedding + lexical) -------------------------

export type RetrievalMode = "hybrid" | "lexical";
export type HybridResult = { spanHits: SpanHit[]; canonHits: CanonHit[]; mode: RetrievalMode };

const canonEmbedText = (c: CanonCandidate) => `${c.title}. ${c.statement}`;
const canonEmbedHash = (c: CanonCandidate) => shortHash(canonEmbedText(c));

/** Ensure every span + approved canon has a cached embedding; embed the misses. */
async function ensureVectors(project: Project): Promise<VecStore | null> {
  const store = await loadVectors(project.id);
  if (store.model && store.model !== EMBEDDING_MODEL) store.items = {}; // model changed → invalidate
  store.model = EMBEDDING_MODEL;

  const need: { id: string; text: string; hash: string }[] = [];
  for (const s of retrievalSources(project)) {
    for (const sp of s.spans) {
      const cur = store.items[sp.id];
      if (!cur || cur.hash !== sp.hash) need.push({ id: sp.id, text: sp.text, hash: sp.hash });
    }
  }
  for (const c of freshApprovedCanon(project)) {
    const h = canonEmbedHash(c);
    const cur = store.items[c.id];
    if (!cur || cur.hash !== h) need.push({ id: c.id, text: canonEmbedText(c), hash: h });
  }

  if (need.length > 0) {
    const vecs = await embedTexts(need.map((n) => n.text), "passage");
    if (!vecs) return null; // embedding failed → signal lexical fallback
    need.forEach((n, i) => {
      store.items[n.id] = { vec: vecs[i], hash: n.hash };
    });
    await saveVectors(project.id, store);
  }
  return store;
}

/**
 * Fuse cosine similarity (0.75) with normalized lexical overlap (0.25).
 * Falls back to pure lexical when embeddings are unavailable or fail.
 */
export async function retrieveHybrid(
  project: Project,
  query: string,
  kSpans = 8,
  kCanon = 8
): Promise<HybridResult> {
  const lexSpans = retrieveSpans(project, query, 50);
  const lexCanon = retrieveCanon(project, query, 50);

  if (!hasEmbeddings()) {
    return { spanHits: lexSpans.slice(0, kSpans), canonHits: lexCanon.slice(0, kCanon), mode: "lexical" };
  }

  const store = await ensureVectors(project);
  const qvec = store ? await embedOne(query, "query") : null;
  if (!store || !qvec) {
    return { spanHits: lexSpans.slice(0, kSpans), canonHits: lexCanon.slice(0, kCanon), mode: "lexical" };
  }

  const lexSpanScore = new Map(lexSpans.map((h) => [h.span.id, h.score]));
  const maxLexSpan = Math.max(1e-6, ...lexSpans.map((h) => h.score));
  const lexCanonScore = new Map(lexCanon.map((h) => [h.canon.id, h.score]));
  const maxLexCanon = Math.max(1e-6, ...lexCanon.map((h) => h.score));
  const labelById = new Map(retrievalSources(project).map((s) => [s.id, s.label]));

  const spanScored: SpanHit[] = [];
  for (const s of retrievalSources(project)) {
    for (const sp of s.spans) {
      const cached = store.items[sp.id];
      if (!cached) continue;
      const cos = Math.max(0, cosine(qvec, cached.vec));
      const lex = (lexSpanScore.get(sp.id) || 0) / maxLexSpan;
      const fused = 0.75 * cos + 0.25 * lex;
      if (fused > 0.08) spanScored.push({ span: sp, score: fused, sourceLabel: labelById.get(s.id) || s.label });
    }
  }
  spanScored.sort((a, b) => b.score - a.score);

  const preferred = preferredCanonIds(project, query);
  const canonScored: CanonHit[] = [];
  for (const c of freshApprovedCanon(project)) {
    const cached = store.items[c.id];
    if (!cached) continue;
    const cos = Math.max(0, cosine(qvec, cached.vec));
    const lex = (lexCanonScore.get(c.id) || 0) / maxLexCanon;
    const fused = 0.75 * cos + 0.25 * lex + (preferred.has(c.id) ? 0.2 : 0);
    if (fused > 0.08 || preferred.has(c.id)) canonScored.push({ canon: c, score: fused });
  }
  canonScored.sort((a, b) => b.score - a.score);

  return { spanHits: spanScored.slice(0, kSpans), canonHits: canonScored.slice(0, kCanon), mode: "hybrid" };
}
