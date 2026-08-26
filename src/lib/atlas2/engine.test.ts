import { describe, expect, it } from "vitest";
import {
  classifyCanonSentence,
  contextFallback,
  extractFallback,
  isAcceptableExtractCandidate,
  isHyperbolicDeathEventOnly,
  isProofreadReviewIssue,
  isSentenceScrapTitle,
  keepStoryReviewIssues,
} from "./engine";
import { buildSource } from "./text";
import type { Project } from "./types";

function projectWith(text: string): Project {
  const source = buildSource({
    id: "source-1",
    ordinal: 1,
    label: "1화",
    kind: "manuscript",
    text,
    createdAt: 1,
  });
  return {
    id: "project-1",
    title: "테스트 작품",
    topic: "",
    genre: "",
    logline: "",
    premise: "",
    toneTags: [],
    characters: [],
    episodeSeeds: [],
    sources: [source],
    candidates: [],
    reviews: [],
    answers: [],
    creationMode: "manuscript",
    manuscripts: [],
    manuscriptRevisions: [],
    createdAt: 1,
    updatedAt: 1,
    genesisProvider: "local",
    genesisFallback: true,
  };
}

describe("atlas2 deterministic canon extraction", () => {
  it.each([
    "서둘러 서랍을 뒤졌지만 긴장 때문인지 손길이 마음같이 따라 주지 않았다.",
    "쌓인 책들 사이로 편지는 커녕 낡은 책갈피가 잡혔다.",
    "그 기적은 목적도 없이 적막 속에서 일어났다.",
    "책상 사이로 바람이 불었다.",
    "건물 사이에는 좁은 골목이 있었다.",
  ])("does not turn ordinary prose into a relationship: %s", (sentence) => {
    expect(classifyCanonSentence(sentence)).not.toBe("relationship");
    const project = projectWith(sentence);
    expect(extractFallback(project, project.sources[0].id, 0)).toEqual([]);
  });

  it.each([
    "윤서와 민호의 관계는 오랜 친구이자 경쟁자다.",
    "두 사람 사이는 사건 이후 멀어졌다.",
    "민호는 윤서를 신뢰한다.",
  ])("recognizes an explicit relationship fact: %s", (sentence) => {
    expect(classifyCanonSentence(sentence)).toBe("relationship");
    const project = projectWith(sentence);
    expect(extractFallback(project, project.sources[0].id, 0)).toMatchObject([
      { kind: "relationship", statement: sentence },
    ]);
    expect(extractFallback(project, project.sources[0].id, 0)[0]?.title).not.toBe("관계");
  });

  it("does not default an unmatched structural-looking sentence to character", () => {
    const sentence = "문을 열고 방 안으로 들어간다.";
    expect(classifyCanonSentence(sentence)).toBeNull();
    const project = projectWith(sentence);
    expect(extractFallback(project, project.sources[0].id, 0)).toEqual([]);
  });

  it("lifts repeating subject names and angle-bracket titles from web-novel prose", () => {
    const text = [
      "도현은 검을 들었다.",
      "도현은 앞으로 나아갔다.",
      "마왕은 한 발 물러났다.",
      "마왕은 검으로 받아쳤다.",
      "마왕은 다시 웃었다.",
      "도현은 물러서지 않았다.",
      "[SYSTEM] <루미나드 : 별빛 아카데미>의 관문이 남았습니다!",
    ].join(" ");
    const project = projectWith(text);
    const titles = extractFallback(project, project.sources[0].id, 0).map((item) => item.title);
    expect(titles).toEqual(expect.arrayContaining(["도현", "마왕", "루미나드 : 별빛 아카데미"]));
  });

  it("lifts a repeatedly mentioned object/possessive name like 마왕", () => {
    const text = [
      "도현은 마왕의 창을 비껴냈다.",
      "마왕을 봉인한 밤의 풍경은 또렷했다.",
      "마왕이 천천히 창을 고쳐 쥐었다.",
      "도현은 마왕에게 다가섰다.",
      "마왕의 방패가 먼저 부서졌다.",
      "도현은 마왕을 마주 보았다.",
    ].join(" ");
    const titles = extractFallback(projectWith(text), "source-1", 0).map((item) => item.title);
    expect(titles).toEqual(expect.arrayContaining(["도현", "마왕"]));
    expect(titles).not.toEqual(expect.arrayContaining(["보이", "고개"]));
  });

  it("does not lift verb endings as character names", () => {
    const text = [
      "있다", "한다", "말한다", "죽어",
    ].flatMap((word) => [`${word}는 한 번 나온다.`, `${word}는 두 번 나온다.`, `${word}는 세 번 나온다.`]).join(" ");
    const project = projectWith(text);
    const titles = extractFallback(project, project.sources[0].id, 0).map((item) => item.title);
    expect(titles).not.toEqual(expect.arrayContaining(["있다", "한다", "말한다", "죽어"]));
  });

  it("does not propose ordinary sentence scraps or system slogans as canon", () => {
    const junk = [
      "병이 다였다.",
      "이름이 떠올랐다.",
      "알고 있었다.",
      "손끝이 문고리에 닿은 그때였다.",
      "것이 보였다.",
      "‘혹시 이대로 쓰러지는 건가?",
      "가 아니라 낡은 나무 향과 포근한",
      "문틈 너머 기사가 다시 손을 흔들어온",
      "그 소식을 듣자마자 나는 여관 창문",
      "오래전 스쳐 지나간 이름.",
      "[SYSTEM] <메인 시나리오>가 시작됩니다.",
      "<루미 나드 아카데미의 말썽 학생에서 으뜸 으로!>",
    ];
    for (const sentence of junk) {
      expect(classifyCanonSentence(sentence)).toBeNull();
    }
    const project = projectWith([
      ...junk,
      "[SYSTEM] <루미나드 : 별빛 아카 데미>의 관문이 남았습니다!",
    ].join("\n"));
    const found = extractFallback(project, project.sources[0].id, 0);
    const titles = found.map((item) => item.title);
    expect(titles).toEqual(["루미나드 : 별빛 아카 데미"]);
    expect(found[0]?.evidence.length).toBeGreaterThan(0);
    expect(found[0]?.statement).not.toMatch(/이 작품 안에 등장한다/);
    expect(titles).not.toEqual(expect.arrayContaining([
      "병이 다였다.",
      "이름",
      "알고 있었다.",
      "손끝",
      "것이 보였다.",
      "메인 시나리오",
      "루미 나드 아카데미의 말썽 학생에서 으뜸 으로!",
    ]));
  });

  it("lifts a one-line identity fact without repeating the whole sentence as the title", () => {
    const sentence = "세린은 기록관이다.";
    expect(classifyCanonSentence(sentence)).toBe("character");
    const found = extractFallback(projectWith(sentence), "source-1", 0);
    expect(found).toMatchObject([{ kind: "character", title: "세린", statement: sentence }]);
  });

  it.each([
    "그녀의 곁을 맴돌듯 따라오던 학생",
    "배고파 죽겠다는 얼굴이군",
    "기사의 소매를 휙",
    "당황한 기사의 발소리",
    "이대로 멈출 리 없었다.",
  ])("does not propose screenshot sentence scraps as canon: %s", (sentence) => {
    const project = projectWith(sentence);
    expect(extractFallback(project, project.sources[0].id, 0)).toEqual([]);
  });

  it("does not lift common role nouns even when they repeat as subjects", () => {
    const text = [
      "학생은 앞으로 나왔다.",
      "학생은 고개를 숙였다.",
      "학생은 다시 말했다.",
      "그녀의 곁을 맴돌듯 따라오던 학생.",
      "기사는 검을 들었다.",
      "기사는 앞으로 나센다.",
      "기사는 다시 말했다.",
      "당황한 기사의 발소리.",
    ].join(" ");
    const titles = extractFallback(projectWith(text), "source-1", 0).map((item) => item.title);
    expect(titles).not.toEqual(expect.arrayContaining(["학생", "기사"]));
  });

  it("does not classify hyperbolic death idioms as events", () => {
    expect(classifyCanonSentence("배고파 죽겠다는 얼굴이군.")).toBeNull();
    expect(classifyCanonSentence("죽을 각오로 나섰다.")).toBeNull();
    expect(extractFallback(projectWith("배고파 죽겠다는 얼굴이군."), "source-1", 0)).toEqual([]);
  });
});

describe("isAcceptableExtractCandidate", () => {
  it("rejects sentence-scrap titles and role-noun character names", () => {
    const sentence = "왕국의 수도는 에테르라고 불린다.";
    expect(isSentenceScrapTitle(sentence, sentence)).toBe(true);
    expect(isSentenceScrapTitle(sentence.slice(0, 16), sentence)).toBe(true);
    expect(isSentenceScrapTitle("에테르", sentence)).toBe(false);

    expect(isAcceptableExtractCandidate({
      kind: "setting",
      title: sentence,
      statement: sentence,
    })).toBe(false);
    expect(isAcceptableExtractCandidate({
      kind: "character",
      title: "학생",
      statement: "도현은 용사이다.",
    })).toBe(false);
    expect(isAcceptableExtractCandidate({
      kind: "character",
      title: "말썽 학생",
      statement: "도현은 용사이다.",
    })).toBe(false);
  });

  it("accepts compact proper-noun titles", () => {
    expect(isAcceptableExtractCandidate({
      kind: "character",
      title: "도현",
      statement: "도현은 검을 들었다.",
    })).toBe(true);
    expect(isAcceptableExtractCandidate({
      kind: "setting",
      title: "루미나드 : 별빛 아카데미",
      statement: "[SYSTEM] <루미나드 : 별빛 아카데미>의 관문이 남았습니다!",
    })).toBe(true);
  });

  it("rejects hyperbolic death-idiom-only event statements", () => {
    expect(isHyperbolicDeathEventOnly("배고파 죽겠다는 얼굴이군.")).toBe(true);
    expect(isHyperbolicDeathEventOnly("죽을 각오로 나섰다.")).toBe(true);
    expect(isHyperbolicDeathEventOnly("마왕을 죽였다.")).toBe(false);
    expect(isAcceptableExtractCandidate({
      kind: "event",
      title: "죽겠다",
      statement: "배고파 죽겠다는 얼굴이군.",
    })).toBe(false);
  });
});

describe("keepStoryReviewIssues", () => {
  it("drops spacing and grammar copyedits quoted from import residue", () => {
    expect(isProofreadReviewIssue({
      title: "문체·말투",
      detail: "초안 전반에 걸쳐 띄어쓰기가 완전히 누락된 문장이 다수 등장하여 가독성을 심각하게 해칩니다.",
      suggestion: "누락된 띄어쓰기를 교정하고, '첫만남을 성사된 것'은 '첫 만남이 성사된 것'으로 수정하는 것을 권장합니다.",
    })).toBe(true);

    const kept = keepStoryReviewIssues(
      [
        {
          id: "iss_1",
          severity: "warning",
          category: "style",
          title: "문체·말투",
          detail: "다수의 띄어쓰기 누락 및 비문",
          excerpt: "직원은내가올줄몰랐다는듯 어정쩡한표정으로받아들였다",
          evidence: [],
          suggestion: "누락된 띄어쓰기를 교정하세요.",
        },
        {
          id: "iss_2",
          severity: "critical",
          category: "continuity",
          title: "왕관 설정 충돌",
          detail: "1화에서 왕관을 내려놓았는데 이 회차에서 다시 왕으로 행동합니다.",
          evidence: ["canon_1"],
        },
      ],
      "띄어쓰기 문제와 설정 충돌이 있습니다.",
    );

    expect(kept.issues.map((issue) => issue.id)).toEqual(["iss_2"]);
    expect(kept.summary).toBe("1건의 검수 항목을 찾았습니다.");
  });

  it("keeps voice/register style notes that are not proofreading", () => {
    expect(isProofreadReviewIssue({
      title: "문체(종결어미) 혼용",
      detail: "해요체와 한다체가 섞여 있습니다.",
    })).toBe(false);
  });
});

describe("contextFallback", () => {
  it("uses the saved overview when no canon is approved", () => {
    const result = contextFallback([], [], "제목: 왕관을 돌려줘\n한 줄: 한서아가 자리를 되찾으려 한다.");
    expect(result.answer).toContain("한서아가 자리를 되찾으려 한다.");
    expect(result.citations[0]).toMatchObject({ id: "overview" });
    expect(result.uncertainty).toBeUndefined();
  });
});
