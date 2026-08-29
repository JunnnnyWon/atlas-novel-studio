import { freshApprovedCanon, retrievalSources } from "./source-lifecycle";
import type { ContextCitation, Project } from "./types";

export const UNGROUNDED_ANSWER =
  "확인한 근거가 없어 단정할 수 없습니다. 설정을 확인하거나 질문을 바꿔 주세요.";

export function allowedCitationIds(project: Project, overview: string): Set<string> {
  const ids = new Set<string>();
  if (overview.trim()) ids.add("overview");
  for (const canon of freshApprovedCanon(project)) ids.add(canon.id);
  for (const source of retrievalSources(project)) {
    ids.add(source.id);
    for (const span of source.spans) ids.add(span.id);
  }
  return ids;
}

export function validateCitations(
  project: Project,
  overview: string,
  citations: ContextCitation[],
): { citations: ContextCitation[]; grounded: boolean } {
  const allowed = allowedCitationIds(project, overview);
  const kept = citations.filter((citation) => allowed.has(citation.id));
  return { citations: kept, grounded: kept.length > 0 };
}

export function enforceGroundedAnswer(input: {
  project: Project;
  overview: string;
  answer: string;
  citations: ContextCitation[];
  uncertainty?: string;
}): {
  answer: string;
  citations: ContextCitation[];
  grounded: boolean;
  uncertainty?: string;
} {
  const validated = validateCitations(input.project, input.overview, input.citations);
  if (validated.grounded) {
    return {
      answer: input.answer,
      citations: validated.citations,
      grounded: true,
      uncertainty: input.uncertainty,
    };
  }
  return {
    answer: UNGROUNDED_ANSWER,
    citations: [],
    grounded: false,
    uncertainty: "근거 없음",
  };
}
