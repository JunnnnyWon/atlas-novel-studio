import type { CanonCandidate, ManuscriptChapter, Project, Source } from "./types";
import { refreshSerialSummaries } from "./serial-summaries";

/** Unique marker used to prove payloads/logs do not include fixture bodies. Do not log chapter content. */
export const LONG_SERIAL_MARKER = "ATLAS-LONG-SERIAL-BODY";

export function longSerialChapterBody(order: number, targetChars: number): string {
  const unit = `${LONG_SERIAL_MARKER}-${order}-`;
  const repeats = Math.max(1, Math.ceil(targetChars / unit.length));
  return unit.repeat(repeats).slice(0, targetChars);
}

export function buildLongSerialFixture(input?: {
  chapters?: number;
  charsPerChapter?: number;
  canonCount?: number;
  sourceCount?: number;
}): Project {
  const chapters = input?.chapters ?? 200;
  const charsPerChapter = input?.charsPerChapter ?? 10_000;
  const canonCount = input?.canonCount ?? 80;
  const sourceCount = input?.sourceCount ?? 40;
  const now = Date.now();
  const manuscripts: ManuscriptChapter[] = Array.from({ length: chapters }, (_, order) => ({
    id: `chapter-${order + 1}`,
    title: `${order + 1}화`,
    order,
    content: longSerialChapterBody(order, charsPerChapter),
    version: 1,
    createdAt: now,
    updatedAt: now,
    workflowStatus: "draft",
  }));
  const sources: Source[] = Array.from({ length: sourceCount }, (_, index) => ({
    id: `src-${index + 1}`,
    label: `자료 ${index + 1}`,
    kind: "note",
    text: `설정 메모 ${index + 1}`,
    createdAt: now,
    state: "active",
    spans: [],
  }));
  const candidates: CanonCandidate[] = Array.from({ length: canonCount }, (_, index) => ({
    id: `canon-${index + 1}`,
    kind: index % 7 === 0 ? "knowledge" : index % 5 === 0 ? "relationship" : "setting",
    title: `설정 ${index + 1}`,
    statement: `확인한 설정 ${index + 1}은 해당 회차부터 참이다.`,
    tags: [],
    confidence: 1,
    confidenceSource: "local",
    evidence: [],
    status: "approved",
    origin: "local",
    createdAt: now + index,
    updatedAt: now + index,
    validFromChapterOrder: index % 20,
    knownByCharacterIds: index % 7 === 0 ? ["주인공"] : undefined,
  }));
  const project: Project = {
    id: "proj_long_serial",
    title: "장기 연재 성능 픽스처",
    topic: "장기 연재 성능 픽스처",
    genre: "판타지",
    logline: "장기 연재 성능 측정용 작품이다.",
    premise: "본문은 리포트에 붙이지 않는다.",
    toneTags: ["테스트"],
    styleGuide: ["고유명사를 바꾸지 않는다.", "대사 말투를 유지한다."],
    characters: [{ name: "주인공", role: "주인공", note: "측정용", voiceSamples: ["그건 내가 알아서 하지."] }],
    episodeSeeds: [],
    sources,
    candidates,
    reviews: [],
    answers: [],
    creationMode: "manuscript",
    manuscripts,
    manuscriptRevisions: [],
    createdAt: now,
    updatedAt: now,
    genesisProvider: "local",
    genesisFallback: true,
  };
  return refreshSerialSummaries(project);
}
