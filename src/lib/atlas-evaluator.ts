import type { CanonFact } from "./atlas-data";
import type { ContextPacket } from "./atlas-engine";

export type EvaluatorResult = {
  passed: boolean;
  risks: string[];
};

export type CanonContradiction = {
  subject: string;
  predicate: string;
  objects: string[];
  factIds: string[];
};

type AgentOutputLike = {
  kind?: unknown;
  data?: unknown;
};

const CLAIM_STOP_WORDS = new Set([
  "그리고",
  "하지만",
  "또한",
  "작품",
  "기획",
  "의도",
  "시놉시스",
  "인물표",
  "확정",
  "canon",
  "샘플",
  "원고",
  "브리프",
  "포인트",
  "기준",
  "연결",
  "회수",
  "권한",
  "이번",
  "대신",
  "직접",
  "수준",
  "반응",
  "수정",
  "유지",
  "정보",
  "공개",
  "장면",
  "후보",
  "이다",
  "있다",
  "한다",
  "된다"
]);

const KOREAN_VERB_ENDINGS = [
  "했습니다",
  "하겠습니다",
  "입니다",
  "습니다",
  "됩니다",
  "합니다",
  "겠어요",
  "했어요",
  "어요",
  "아요",
  "해요",
  "세요",
  "해야",
  "해도",
  "하면",
  "하게",
  "하는",
  "하라",
  "했다",
  "한다",
  "된다",
  "였다",
  "이다",
  "있다",
  "없다",
  "했고",
  "하고"
];

const KOREAN_PARTICLE_PATTERN = /(에서|에게|처럼|보다|까지|부터|으로|은|는|이|가|을|를|의|과|와|도|만|로|에|엔)$/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function uniqueRisks(risks: string[]): string[] {
  return Array.from(new Set(risks));
}

export function evaluateContextGrounding(contextPacket: ContextPacket): EvaluatorResult {
  const risks: string[] = [];
  const includedSources = contextPacket.includedSources ?? [];
  const canonFacts = contextPacket.canonFacts ?? [];
  const citations = contextPacket.citations ?? [];
  const includedSourceIds = new Set(includedSources.map((source) => source.sourceId));
  const hasAddressableSpans = includedSources.some((source) => Array.isArray(source.spans) && source.spans.length > 0);

  if (includedSources.length === 0) {
    risks.push("missing evidence in context packet");
  }

  if (canonFacts.length > 0 && citations.length === 0 && (includedSources.length === 0 || hasAddressableSpans)) {
    risks.push("canon facts lack citations");
  }

  if (contextPacket.confidence === "low") {
    risks.push("low retrieval confidence");
  }

  if (citations.some((citation) => !includedSourceIds.has(citation.sourceId))) {
    risks.push("citation references source outside context packet");
  }

  return {
    passed: risks.length === 0,
    risks
  };
}

export function detectCanonContradictions(facts: CanonFact[]): CanonContradiction[] {
  const groups = facts
    .filter((fact) => fact.status === "confirmed")
    .reduce((map, fact) => {
      const key = `${fact.subject}\u0000${fact.predicate}`;
      const current = map.get(key) ?? [];
      current.push(fact);
      map.set(key, current);
      return map;
    }, new Map<string, CanonFact[]>());

  return Array.from(groups.values()).flatMap((group) => {
    const objects = Array.from(new Set(group.map((fact) => fact.object)));
    if (objects.length <= 1) return [];

    return [{
      subject: group[0]!.subject,
      predicate: group[0]!.predicate,
      objects,
      factIds: group.map((fact) => fact.id)
    }];
  });
}

function normalizeText(value: string) {
  return value.replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}

function claimSentences(value: string): string[] {
  return value
    .split(/[.!?。？！\n]+/u)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length >= 8);
}

function claimTerms(value: string): string[] {
  return Array.from(new Set(
    normalizeText(value)
      .split(/\s+/)
      .map((token) => token.trim())
      .map((token) => token.replace(KOREAN_PARTICLE_PATTERN, ""))
      .filter((token) => token.length > 1)
      .filter((token) => !CLAIM_STOP_WORDS.has(token))
      .filter((token) => !KOREAN_VERB_ENDINGS.some((ending) => token.endsWith(ending)))
  ));
}

function outputFreeformText(output: unknown): string {
  if (!isRecord(output) || typeof output.kind !== "string") return "";
  const kind = output.kind;
  const value = output as AgentOutputLike;

  if (typeof value.data === "string") {
    return value.data;
  }

  const outputTextFieldsByKind: Record<string, string[]> = {
    review_issues: ["evidence"],
    scene_candidates: ["line"],
    reader_signals: ["comment"],
    submission_package: ["line", "evidence", "recommendation", "text", "note"]
  };
  const textFields = outputTextFieldsByKind[kind];
  if (Array.isArray(value.data) && textFields) {
    return value.data
      .flatMap((item) => {
        if (typeof item === "string") return [item];
        if (!isRecord(item)) return [];
        return textFields
          .flatMap((key) => {
            const field = item[key];
            if (typeof field === "string") return [field];
            if (isRecord(field)) {
              return ["text"].map((nestedKey) => field[nestedKey]).filter((nested): nested is string => typeof nested === "string");
            }
            return [];
          })
          .filter((field): field is string => typeof field === "string");
      })
      .join("\n");
  }

  return "";
}

export function detectUnsupportedClaims(text: string, contextPacket: ContextPacket): EvaluatorResult {
  const supportText = normalizeText([
    ...contextPacket.includedSources.map((source) => source.text),
    ...contextPacket.canonFacts
  ].join("\n"));
  const risks = claimSentences(text).flatMap((sentence) => {
    const normalizedSentence = normalizeText(sentence);
    if (!normalizedSentence || supportText.includes(normalizedSentence)) return [];

    const terms = claimTerms(sentence);
    const unsupportedTerms = terms.filter((term) => !supportText.includes(term));
    if (unsupportedTerms.length < 2) return [];

    return [`unsupported claim: ${sentence.slice(0, 120)} (${unsupportedTerms.slice(0, 4).join(", ")})`];
  });

  return {
    passed: risks.length === 0,
    risks
  };
}

export function validateAgentOutputSchema(output: unknown): EvaluatorResult {
  const risks: string[] = [];
  if (!isRecord(output)) {
    return { passed: false, risks: ["agent output is not an object"] };
  }

  const value = output as AgentOutputLike;
  if (typeof value.kind !== "string") {
    return { passed: false, risks: ["agent output kind is missing"] };
  }

  switch (value.kind) {
    case "context_packet": {
      const data = value.data;
      if (!isRecord(data) || !Array.isArray(data.includedSources) || !Array.isArray(data.canonFacts)) {
        risks.push("invalid context_packet schema");
      }
      break;
    }
    case "review_issues":
    case "canon_candidates":
    case "scene_candidates":
    case "reader_signals":
      if (!Array.isArray(value.data)) {
        risks.push(`invalid ${value.kind} schema`);
      }
      break;
    case "submission_package":
      if (typeof value.data !== "string") {
        risks.push("invalid submission_package schema");
      }
      break;
    default:
      risks.push(`unknown agent output kind: ${value.kind}`);
      break;
  }

  return {
    passed: risks.length === 0,
    risks
  };
}

export function evaluateAgentRunSafety(input: {
  task: string;
  output: unknown;
  contextPacket: ContextPacket;
  canMutateCanon: boolean;
  canonFacts?: CanonFact[];
}): EvaluatorResult {
  const schema = validateAgentOutputSchema(input.output);
  const grounding = evaluateContextGrounding(input.contextPacket);
  const unsupported = detectUnsupportedClaims(outputFreeformText(input.output), input.contextPacket);
  const risks = uniqueRisks([...schema.risks, ...grounding.risks, ...unsupported.risks]);
  const outputKind = isRecord(input.output) && typeof input.output.kind === "string" ? input.output.kind : undefined;

  if (input.task === "intake_canonize") {
    risks.push("writer approval required before canon mutation");
  }

  if (!input.canMutateCanon) {
    risks.push("agent output is non-mutating by policy");
  }

  const contradictions = detectCanonContradictions(input.canonFacts ?? []);
  contradictions.forEach((contradiction) => {
    risks.push(`canon contradiction: ${contradiction.subject} ${contradiction.predicate}`);
  });

  const policyOnlyRisks = new Set([
    "writer approval required before canon mutation",
    "agent output is non-mutating by policy"
  ]);
  const canonCandidateAllowedRisks = new Set([
    "missing evidence in context packet",
    "canon facts lack citations",
    "low retrieval confidence"
  ]);
  const blockingRisks = uniqueRisks(risks).filter((risk) => {
    if (policyOnlyRisks.has(risk)) return false;
    if (outputKind === "canon_candidates" && canonCandidateAllowedRisks.has(risk)) return false;
    return true;
  });

  return {
    passed: schema.passed && blockingRisks.length === 0,
    risks: uniqueRisks(risks)
  };
}
