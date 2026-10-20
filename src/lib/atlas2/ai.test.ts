import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, Source } from "./types";

const mocks = vi.hoisted(() => ({
  callLlm: vi.fn(),
  hasLlmFor: vi.fn(() => true),
  retrieveHybrid: vi.fn(),
}));

vi.mock("./llm", () => ({
  callLlm: mocks.callLlm,
  hasLlmFor: mocks.hasLlmFor,
  extractJson: (content: string) => JSON.parse(content),
}));

vi.mock("./retrieval", () => ({
  retrieveHybrid: (...args: unknown[]) => mocks.retrieveHybrid(...args),
}));

import { runContext, runExtract, runManuscriptOverview, runReview } from "./ai";
import { buildSource } from "./text";

function fixture(text: string): { project: Project; source: Source } {
  const source = buildSource({
    id: "source-1",
    ordinal: 1,
    label: "1화",
    kind: "manuscript",
    text,
    createdAt: 1,
  });
  const project: Project = {
    id: "project-1", title: "작품", topic: "", genre: "", logline: "", premise: "",
    toneTags: [], characters: [], episodeSeeds: [], sources: [source], candidates: [], reviews: [], answers: [],
    creationMode: "manuscript", manuscripts: [], manuscriptRevisions: [], createdAt: 1, updatedAt: 1,
    genesisProvider: "local", genesisFallback: true,
  };
  return { project, source };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.hasLlmFor.mockReturnValue(true);
  mocks.retrieveHybrid.mockResolvedValue({ canonHits: [], spanHits: [], mode: "lexical" });
});

describe("runExtract", () => {
  it("respects a valid AI response with no candidates", async () => {
    mocks.callLlm.mockResolvedValue({
      ok: true,
      content: JSON.stringify({ candidates: [] }),
      model: "deepseek-flash",
      latencyMs: 1,
    });
    const { project, source } = fixture(
      "서둘러 서랍을 뒤졌지만 긴장 때문인지 손길이 마음같이 따라 주지 않았다."
    );

    await expect(runExtract(project, source)).resolves.toEqual({
      candidates: [],
      provider: "deepseek",
      fallback: false,
    });
    expect(mocks.callLlm).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({
        task: "extract",
        json: true,
        timeoutMs: 90_000,
        requireKeys: ["candidates"],
      }),
    );
  });

  it("rejects an AI relationship candidate when its cited prose has no explicit relationship", async () => {
    const { project, source } = fixture(
      "서둘러 서랍을 뒤졌지만 긴장 때문인지 손길이 마음같이 따라 주지 않았다. " +
      "쌓인 책들 사이로 편지는 커녕 낡은 책갈피가 잡혔다."
    );
    mocks.callLlm.mockResolvedValue({
      ok: true,
      content: JSON.stringify({
        candidates: [{
          kind: "relationship",
          title: "관계",
          statement: source.spans[0].text,
          evidence: [source.spans[0].id],
        }],
      }),
      model: "deepseek-flash",
      latencyMs: 1,
    });

    await expect(runExtract(project, source)).resolves.toEqual({
      candidates: [],
      provider: "deepseek",
      fallback: false,
    });
  });

  it("rejects an AI event candidate for an ordinary momentary action", async () => {
    const { project, source } = fixture(
      "쌓인 책들 사이로 편지는 커녕 낡은 책갈피가 잡혔다."
    );
    mocks.callLlm.mockResolvedValue({
      ok: true,
      content: JSON.stringify({
        candidates: [{
          kind: "event",
          title: "책갈피를 집음",
          statement: "쌓인 책들 사이에서 낡은 책갈피를 집었다.",
          evidence: [source.spans[0].id],
        }],
      }),
      model: "deepseek-flash",
      latencyMs: 1,
    });

    await expect(runExtract(project, source)).resolves.toEqual({
      candidates: [],
      provider: "deepseek",
      fallback: false,
    });
  });

  it("keeps an AI relationship candidate backed by an explicit relationship sentence", async () => {
    const { project, source } = fixture("윤서와 민호의 관계는 오랜 친구이자 경쟁자다.");
    mocks.callLlm.mockResolvedValue({
      ok: true,
      content: JSON.stringify({
        candidates: [{
          kind: "relationship",
          title: "윤서와 민호",
          statement: "윤서와 민호는 오랜 친구이자 경쟁자다.",
          evidence: [source.spans[0].id],
        }],
      }),
      model: "deepseek-flash",
      latencyMs: 1,
    });

    const result = await runExtract(project, source);

    expect(result).toMatchObject({ provider: "deepseek", fallback: false });
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({ kind: "relationship", title: "윤서와 민호" });
  });

  it("keeps a named setting directly supported by scenario prose even when the local classifier is conservative", async () => {
    const { project, source } = fixture("엘로디는 지하 기록실에서 황실 문서를 번역했다.");
    mocks.callLlm.mockResolvedValue({
      ok: true,
      content: JSON.stringify({
        candidates: [{
          kind: "setting",
          title: "지하 기록실",
          statement: "엘로디는 지하 기록실에서 황실 문서를 번역했다.",
          evidence: [source.spans[0].id],
          confidence: 0.82,
        }],
      }),
      model: "deepseek-flash",
      latencyMs: 1,
    });

    const result = await runExtract(project, source);

    expect(result).toMatchObject({ provider: "deepseek", fallback: false });
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({ kind: "setting", title: "지하 기록실" });
  });

  it("still rejects a setting name that is not grounded in its cited sentence", async () => {
    const { project, source } = fixture("엘로디는 복도를 달렸다.");
    mocks.callLlm.mockResolvedValue({
      ok: true,
      content: JSON.stringify({
        candidates: [{
          kind: "setting",
          title: "황실 기록실",
          statement: "황실 기록실에는 금서가 보관되어 있다.",
          evidence: [source.spans[0].id],
        }],
      }),
      model: "deepseek-flash",
      latencyMs: 1,
    });

    await expect(runExtract(project, source)).resolves.toMatchObject({
      provider: "deepseek",
      fallback: false,
      candidates: [],
    });
  });

  it("falls back with a diagnostic reason only when every AI window fails", async () => {
    mocks.callLlm.mockResolvedValue({ ok: false, reason: "http-400:model-not-found" });
    const { project, source } = fixture("윤서와 민호의 관계는 오랜 친구다.");

    const result = await runExtract(project, source);

    expect(result.provider).toBe("local");
    expect(result.fallback).toBe(true);
    expect(result.fallbackReason).toContain("model-not-found");
    expect(result.candidates[0]).toMatchObject({ kind: "relationship" });
  });

  it("keeps successful results when another extraction window fails", async () => {
    const longText = `${"평범한 서술이 이어진다. ".repeat(700)}\n윤서와 민호의 관계는 친구다.`;
    const { project, source } = fixture(longText);
    mocks.callLlm
      .mockResolvedValueOnce({ ok: false, reason: "timeout" })
      .mockResolvedValue({
        ok: true,
        content: JSON.stringify({
          candidates: [{
            kind: "relationship",
            title: "윤서와 민호",
            statement: "윤서와 민호는 친구다.",
            evidence: [source.spans.at(-1)?.id],
          }],
        }),
        model: "deepseek-flash",
        latencyMs: 1,
      });

    const result = await runExtract(project, source);

    expect(result).toMatchObject({ provider: "deepseek", fallback: false });
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0].evidence).toEqual([source.spans.at(-1)?.id]);
  });

  it("rejects LLM character candidates with role-noun or whitespace titles", async () => {
    const { project, source } = fixture("도현은 용사이다.");
    mocks.callLlm.mockResolvedValue({
      ok: true,
      content: JSON.stringify({
        candidates: [
          {
            kind: "character",
            title: "학생",
            statement: "도현은 용사이다.",
            evidence: [source.spans[0].id],
          },
          {
            kind: "character",
            title: "말썽 학생",
            statement: "도현은 용사이다.",
            evidence: [source.spans[0].id],
          },
        ],
      }),
      model: "deepseek-flash",
      latencyMs: 1,
    });

    const result = await runExtract(project, source);

    expect(result).toMatchObject({ provider: "deepseek", fallback: false, candidates: [] });
  });

  it("rejects LLM candidates whose title is a sentence scrap", async () => {
    const sentence = "왕국의 수도는 에테르라고 불린다.";
    const { project, source } = fixture(sentence);
    mocks.callLlm.mockResolvedValue({
      ok: true,
      content: JSON.stringify({
        candidates: [{
          kind: "setting",
          title: sentence,
          statement: sentence,
          evidence: [source.spans[0].id],
        }],
      }),
      model: "deepseek-flash",
      latencyMs: 1,
    });

    const result = await runExtract(project, source);

    expect(result).toMatchObject({ provider: "deepseek", fallback: false, candidates: [] });
  });

  it("rejects LLM event candidates that only signal hyperbolic death idioms", async () => {
    const { project, source } = fixture("배고파 죽겠다는 얼굴이군. 마왕을 죽였다.");
    mocks.callLlm.mockResolvedValue({
      ok: true,
      content: JSON.stringify({
        candidates: [{
          kind: "event",
          title: "죽겠다",
          statement: "배고파 죽겠다는 얼굴이군.",
          evidence: [source.spans[0].id],
        }],
      }),
      model: "deepseek-flash",
      latencyMs: 1,
    });

    const result = await runExtract(project, source);

    expect(result).toMatchObject({ provider: "deepseek", fallback: false, candidates: [] });
  });

  it("keeps LLM candidates with compact proper-noun titles", async () => {
    const text = "도현은 용사이다. 에테르 왕국은 고대 마법의 중심지이다.";
    const { project, source } = fixture(text);
    mocks.callLlm.mockResolvedValue({
      ok: true,
      content: JSON.stringify({
        candidates: [
          {
            kind: "character",
            title: "도현",
            statement: "도현은 용사이다.",
            evidence: [source.spans[0].id],
          },
          {
            kind: "setting",
            title: "루미나드 : 별빛 아카데미",
            statement: "에테르 왕국은 고대 마법의 중심지이다.",
            evidence: [source.spans[1]?.id ?? source.spans[0].id],
          },
        ],
      }),
      model: "deepseek-flash",
      latencyMs: 1,
    });

    const result = await runExtract(project, source);

    expect(result).toMatchObject({ provider: "deepseek", fallback: false });
    expect(result.candidates.map((c) => c.title)).toEqual(
      expect.arrayContaining(["도현", "루미나드 : 별빛 아카데미"]),
    );
  });
});

describe("runManuscriptOverview", () => {
  it("keeps varied webnovel title candidates and selects the primary title", async () => {
    const { project } = fixture("제국의 몰락을 예견한 통역관은 황태자의 비밀 회담에 불려 갔다.");
    project.manuscripts = [{
      id: "chapter-1",
      title: "1화",
      order: 0,
      content: "제국의 몰락을 예견한 통역관은 황태자의 비밀 회담에 불려 갔다.",
      version: 1,
      createdAt: 1,
      updatedAt: 1,
    }];
    mocks.callLlm.mockResolvedValue({
      ok: true,
      content: JSON.stringify({
        title: "멸망을 읽는 황실 통역관",
        titleCandidates: [
          "멸망을 읽는 황실 통역관",
          "황태자의 비밀을 통역하시겠습니까?",
          "몰락할 제국의 통역관이 되었다",
          "예언을 숨긴 통역관",
        ],
        genre: "로맨스 판타지",
        logline: "제국의 몰락을 예견한 통역관이 황태자의 비밀 회담에 끌려든다.",
        premise: "통역관은 자신이 읽은 멸망의 징조를 숨긴 채 황실의 비밀을 옮겨야 한다.",
        toneTags: ["긴장", "황실", "비밀"],
        characters: [{ name: "엘로디", role: "통역관", note: "멸망의 징조를 읽는다." }],
        episodeSeeds: [{ no: 1, title: "비밀 회담", beat: "황태자의 회담에 불려 간다." }],
      }),
      model: "deepseek-flash",
      latencyMs: 1,
    });

    const result = await runManuscriptOverview(project);

    expect(result).toMatchObject({
      ok: true,
      suggestion: {
        title: "멸망을 읽는 황실 통역관",
        titleCandidates: expect.arrayContaining([
          "황태자의 비밀을 통역하시겠습니까?",
          "몰락할 제국의 통역관이 되었다",
        ]),
      },
    });
  });
});

describe("runReview", () => {
  it("does not surface import-residue spacing as a review issue", async () => {
    const { project } = fixture("직원은내가올줄몰랐다는듯 어정쩡한표정으로받아들였다");
    mocks.callLlm.mockResolvedValue({
      ok: true,
      content: JSON.stringify({
        summary: "띄어쓰기 누락이 많습니다.",
        issues: [{
          severity: "warning",
          category: "style",
          title: "문체·말투",
          detail: "다수의 띄어쓰기 누락 및 비문",
          excerpt: "직원은내가올줄몰랐다는듯 어정쩡한표정으로받아들였다",
          suggestion: "누락된 띄어쓰기를 교정하세요.",
        }],
      }),
      model: "gemini-3.8-flash",
      latencyMs: 1,
    });

    await expect(runReview(project, "6화", project.sources[0].text)).resolves.toMatchObject({
      provider: "gemini",
      fallback: false,
      issues: [],
      summary: "이 초안에서 설정과 어긋난 앞뒤는 보이지 않았습니다.",
    });
  });
});

describe("runContext", () => {
  it("sends saved overview to the model when no canon is approved", async () => {
    const { project } = fixture("옛 명부에는 한서아에 대한 기록이 짧게 남아 있었다.");
    project.overviewStatus = "ready";
    project.title = "왕관을 돌려줘";
    project.logline = "왕관을 잃은 한서아가 자리를 되찾으려 한다.";
    project.premise = "한서아는 윤재현에게 왕관을 돌려달라고 한다.";
    project.manuscripts = [{
      id: "chapter_6",
      title: "6화",
      order: 0,
      content: "옛 명부에는 한서아에 대한 기록이 짧게 남아 있었다. 윤재현은 문을 열지 않았다.",
      version: 1,
      createdAt: 1,
      updatedAt: 1,
    }];
    mocks.callLlm.mockResolvedValue({
      ok: true,
      content: JSON.stringify({
        verdict: "confirmed",
        conclusion: "한서아가 왕관을 잃은 뒤 자리를 되찾으려 한다.",
        items: [{ text: "한서아는 자리를 되찾으려 한다.", citationIds: ["overview"] }],
        gaps: [],
        followUps: ["윤재현은 왜 문을 열지 않았나?"],
      }),
      model: "solar-pro4",
      latencyMs: 1,
    });

    const result = await runContext(project, "무슨 내용인지 설명해줘.");
    const prompt = String(mocks.callLlm.mock.calls[0][0][1].content);
    expect(prompt).toContain("[작품 개요]");
    expect(prompt).toContain("왕관을 잃은 한서아");
    expect(prompt).toContain("승인 설정이 비어 있어도");
    expect(result).toMatchObject({
      fallback: false,
      kind: "fact",
      verdict: "confirmed",
      conclusion: "한서아가 왕관을 잃은 뒤 자리를 되찾으려 한다.",
      citations: [{ id: "overview" }],
      followUps: ["윤재현은 왜 문을 열지 않았나?"],
    });
    expect(result.answer).toContain("한서아는 자리를 되찾으려 한다.");
  });

  it("drops items whose citations do not exist and weakens the verdict", async () => {
    const { project, source } = fixture("아르노는 노르트 공작이다. 세리아는 계약 결혼을 했다.");
    const span = source.spans[0];
    mocks.callLlm.mockResolvedValue({
      ok: true,
      content: JSON.stringify({
        verdict: "confirmed",
        conclusion: "**아르노**는 세리아의 계약 남편입니다.",
        items: [
          { label: "정체", text: "아르노는 노르트 공작이다.", citationIds: [span.id] },
          { label: "목표", text: "아르노는 황위를 노린다.", citationIds: ["made-up-id"] },
        ],
        gaps: ["계약을 제안한 이유"],
        followUps: ["세리아는 언제 알았나?", "세리아는 언제 알았나?"],
      }),
      model: "solar-pro4",
      latencyMs: 1,
    });
    const result = await runContext(project, "아르노는 어떤 인물이야?", { kind: "character" });
    expect(result.verdict).toBe("partial");
    expect(result.conclusion).toBe("아르노는 세리아의 계약 남편입니다.");
    expect(result.items).toEqual([{ label: "정체", text: "아르노는 노르트 공작이다.", citationIds: [span.id] }]);
    expect(result.gaps).toEqual(["계약을 제안한 이유", "아르노는 황위를 노린다."]);
    expect(result.followUps).toEqual(["세리아는 언제 알았나?"]);
    expect(result.citations.map((citation) => citation.id)).toEqual([span.id]);
    // Writer-facing location, not the raw span id.
    expect(result.citations[0].ref).toBe("1화 · 1번째 문단");
  });

  it("marks an answer without any valid evidence as unknown", async () => {
    const { project } = fixture("아무 관련 없는 문장.");
    mocks.callLlm.mockResolvedValue({
      ok: true,
      content: JSON.stringify({ verdict: "confirmed", conclusion: "예, 알고 있습니다.", items: [{ text: "안다", citationIds: ["nope"] }] }),
      model: "solar-pro4",
      latencyMs: 1,
    });
    const result = await runContext(project, "도현은 알고 있어?");
    expect(result).toMatchObject({ verdict: "unknown", grounded: false, items: [], gaps: ["안다"] });
  });

  it("puts the thread and selected passage into the prompt and the retrieval query", async () => {
    const { project, source } = fixture("아르노는 노르트 공작이다.");
    mocks.callLlm.mockResolvedValue({
      ok: true,
      content: JSON.stringify({ verdict: "confirmed", conclusion: "어긋나지 않습니다.", items: [{ text: "공작이다", citationIds: [source.spans[0].id] }] }),
      model: "solar-pro4",
      latencyMs: 1,
    });
    const result = await runContext(project, "그 사람이 여기서 한 말이 맞아?", {
      thread: [{ question: "아르노는 누구야?", conclusion: "아르노는 노르트 공작입니다." }],
      selection: { chapterTitle: "2화", text: "“나는 공작이다.” 아르노가 말했다." },
      scopeLabel: "2화까지",
    });
    const prompt = String(mocks.callLlm.mock.calls[0][0][1].content);
    expect(prompt).toContain("[이전 대화 — 맥락 참고용, 근거 아님]");
    expect(prompt).toContain("아르노는 누구야?");
    expect(prompt).toContain("[작가가 고른 문단 — 2화]");
    expect(prompt).toContain("이 장면 확인 · 2화까지");
    expect(String(mocks.retrieveHybrid.mock.calls[0][1])).toContain("아르노는 누구야?");
    expect(result.kind).toBe("scene");
  });

  it("falls back to structured evidence when the model fails", async () => {
    const { project, source } = fixture("아르노는 노르트 공작이다.");
    mocks.retrieveHybrid.mockResolvedValue({
      canonHits: [],
      spanHits: [{ span: source.spans[0], score: 1, sourceLabel: "1화" }],
      mode: "lexical",
    });
    mocks.callLlm.mockResolvedValue({ ok: false, reason: "timeout" });
    const result = await runContext(project, "아르노는 누구야?");
    expect(result).toMatchObject({ fallback: true, provider: "local", verdict: "partial" });
    expect(result.items[0]).toMatchObject({ label: "1화", citationIds: [source.spans[0].id] });
  });
});

