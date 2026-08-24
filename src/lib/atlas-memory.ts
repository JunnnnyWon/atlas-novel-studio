import type { AtlasProject, CanonFact, EvidenceSource } from "./atlas-data";

export type RetrievalMethod = "exact" | "vector" | "graph" | "timeline" | "summary";

export type MemorySource = {
  sourceId: string;
  label: string;
  reason: string;
  score: number;
  text: string;
  retrievalMethods: RetrievalMethod[];
};

export type RetrievalTrace = {
  method: RetrievalMethod;
  sourceId: string;
  score: number;
  reason: string;
};

export type CanonGraph = {
  nodes: string[];
  edges: Array<{
    from: string;
    to: string;
    predicate: string;
    type: "relationship" | "event" | "location" | "object" | "secret" | "knowledge_state" | "foreshadowing" | "generic";
    factId: string;
  }>;
  neighbors: Map<string, string[]>;
  factsByNode: Map<string, CanonFact[]>;
};

export type HybridRetrievalResult = {
  sources: MemorySource[];
  trace: RetrievalTrace[];
};

const STOP_WORDS = new Set(["그리고", "하지만", "있다", "한다", "그는", "나는", "이번", "기준", "무엇"]);

function tokenize(value: string): string[] {
  return value
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token));
}

function sourceText(source: EvidenceSource): string {
  return `${source.label} ${source.text} ${source.tags.join(" ")}`;
}

function sourceById(project: AtlasProject): Map<string, EvidenceSource> {
  return new Map(project.sources.map((source) => [source.id, source]));
}

function addUnique<T>(items: T[], item: T): T[] {
  return items.includes(item) ? items : items.concat(item);
}

function textScore(query: string, source: EvidenceSource): number {
  const queryTokens = tokenize(query);
  if (queryTokens.length === 0) return 0;

  const haystack = sourceText(source);
  return queryTokens.reduce((score, token) => {
    const exact = haystack.includes(token) ? 2 : 0;
    const tagHit = source.tags.some((tag) => tag.includes(token) || token.includes(tag)) ? 3 : 0;
    return score + exact + tagHit;
  }, 0);
}

function ngrams(value: string): Set<string> {
  const compact = value.replace(/\s+/g, "");
  const grams = new Set<string>();

  for (let index = 0; index < compact.length - 1; index += 1) {
    grams.add(compact.slice(index, index + 2));
  }

  return grams;
}

function vectorScore(query: string, source: EvidenceSource): number {
  const queryTokens = tokenize(query);
  const sourceTokens = tokenize(sourceText(source));
  const tokenOverlap = queryTokens.filter((token) =>
    sourceTokens.some((sourceToken) => sourceToken.includes(token) || token.includes(sourceToken))
  ).length;

  const queryGrams = ngrams(query);
  const sourceGrams = ngrams(sourceText(source));
  const gramOverlap = Array.from(queryGrams).filter((gram) => sourceGrams.has(gram)).length;
  const gramDenominator = Math.sqrt(Math.max(queryGrams.size, 1) * Math.max(sourceGrams.size, 1));
  const gramSimilarity = gramOverlap / gramDenominator;

  return tokenOverlap + gramSimilarity * 4;
}

function factEntities(fact: CanonFact): [string, string] {
  return [fact.subject, fact.object];
}

function graphEdgeType(fact: CanonFact): CanonGraph["edges"][number]["type"] {
  const signal = `${fact.predicate} ${fact.tags.join(" ")} ${fact.subject} ${fact.object}`;

  if (/relationship|관계|감정선/.test(signal)) return "relationship";
  if (/does-not-know|knows|지식상태|회귀 사실|알지 못|모른/.test(signal)) return "knowledge_state";
  if (/secret|비밀|숨긴|hides-secret/.test(signal)) return "secret";
  if (/located|장소|위치|도서관|기록실|금고|서고/.test(signal)) return "location";
  if (/owned-by|소유|소유물|열쇠|반지|만년필/.test(signal)) return "object";
  if (/caused-by|event|사건|원인|참사/.test(signal)) return "event";
  if (/pays-off|setup-for|connects-to|복선|회수|단서/.test(signal)) return "foreshadowing";
  return "generic";
}

export function buildCanonGraph(project: AtlasProject): CanonGraph {
  const neighbors = new Map<string, string[]>();
  const factsByNode = new Map<string, CanonFact[]>();
  const edges: CanonGraph["edges"] = [];

  project.canonFacts.forEach((fact) => {
    const [subject, object] = factEntities(fact);
    neighbors.set(subject, addUnique(neighbors.get(subject) ?? [], object));
    neighbors.set(object, addUnique(neighbors.get(object) ?? [], subject));
    factsByNode.set(subject, addUnique(factsByNode.get(subject) ?? [], fact));
    factsByNode.set(object, addUnique(factsByNode.get(object) ?? [], fact));
    edges.push({
      from: subject,
      to: object,
      predicate: fact.predicate,
      type: graphEdgeType(fact),
      factId: fact.id
    });
  });

  return {
    nodes: Array.from(neighbors.keys()),
    edges,
    neighbors,
    factsByNode
  };
}

function matchingGraphStarts(query: string, graph: CanonGraph): string[] {
  const queryTokens = tokenize(query);
  return graph.nodes.filter((node) => query.includes(node) || queryTokens.some((token) => node.includes(token)));
}

function graphPaths(starts: string[], graph: CanonGraph, maxDepth = 2): Array<{ node: string; path: string[] }> {
  const paths: Array<{ node: string; path: string[] }> = [];

  starts.forEach((start) => {
    const queue: Array<{ node: string; path: string[] }> = [{ node: start, path: [start] }];
    const seen = new Set([start]);

    while (queue.length > 0) {
      const current = queue.shift();
      if (!current) continue;

      paths.push(current);

      if (current.path.length > maxDepth + 1) continue;

      (graph.neighbors.get(current.node) ?? []).forEach((neighbor) => {
        if (!seen.has(neighbor)) {
          seen.add(neighbor);
          queue.push({ node: neighbor, path: current.path.concat(neighbor) });
        }
      });
    }
  });

  return paths;
}

function addMemorySource(
  entries: Map<string, MemorySource>,
  source: EvidenceSource,
  method: RetrievalMethod,
  score: number,
  reason: string
) {
  const existing = entries.get(source.id);

  if (existing) {
    existing.score += score;
    existing.retrievalMethods = addUnique(existing.retrievalMethods, method);
    if (!existing.reason.includes(reason)) {
      existing.reason = `${existing.reason}; ${reason}`;
    }
    return;
  }

  entries.set(source.id, {
    sourceId: source.id,
    label: source.label,
    reason,
    score,
    text: source.text,
    retrievalMethods: [method]
  });
}

export function retrieveHybridContext(query: string, project: AtlasProject): HybridRetrievalResult {
  const entries = new Map<string, MemorySource>();
  const trace: RetrievalTrace[] = [];
  const sourcesById = sourceById(project);

  project.sources.forEach((source) => {
    const exact = textScore(query, source);
    if (exact > 0) {
      const score = exact * 10;
      const reason = `${source.tags.slice(0, 3).join(", ")} exact/tag match`;
      addMemorySource(entries, source, "exact", score, reason);
      trace.push({ method: "exact", sourceId: source.id, score, reason });
    }

    const semantic = vectorScore(query, source);
    if (semantic >= 1.1) {
      const score = Math.round(semantic * 6);
      const reason = `${source.tags.slice(0, 3).join(", ")} semantic similarity`;
      addMemorySource(entries, source, "vector", score, reason);
      trace.push({ method: "vector", sourceId: source.id, score, reason });
    }
  });

  const graph = buildCanonGraph(project);
  const starts = matchingGraphStarts(query, graph);
  graphPaths(starts, graph).forEach(({ node, path }) => {
    (graph.factsByNode.get(node) ?? []).forEach((fact) => {
      const source = sourcesById.get(fact.sourceId);
      if (!source) return;

      const score = Math.max(8, 24 - path.length * 4);
      const reason = `graph path: ${path.join(" -> ")}`;
      addMemorySource(entries, source, "graph", score, reason);
      trace.push({ method: "graph", sourceId: source.id, score, reason });
    });
  });

  return {
    sources: Array.from(entries.values())
      .sort((a, b) => b.score - a.score)
      .slice(0, 6),
    trace
  };
}
