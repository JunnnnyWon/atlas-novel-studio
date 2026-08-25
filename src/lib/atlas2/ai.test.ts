import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, Source } from "./types";

const mocks = vi.hoisted(() => ({
  callLlm: vi.fn(),
  hasLlmFor: vi.fn(() => true),
}));

vi.mock("./llm", () => ({
  callLlm: mocks.callLlm,
  hasLlmFor: mocks.hasLlmFor,
  extractJson: (content: string) => JSON.parse(content),
}));

import { runExtract, runReview } from "./ai";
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
});

describe("runExtract", () => {
  it("respects a valid AI response with no candidates", async () => {
    mocks.callLlm.mockResolvedValue({
      ok: true,
      content: JSON.stringify({ candidates: [] }),
      model: "deepseek-v4-pro",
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
      model: "deepseek-v4-flash",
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
      model: "deepseek-v4-flash",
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
      model: "deepseek-v4-flash",
      latencyMs: 1,
    });

    const result = await runExtract(project, source);

    expect(result).toMatchObject({ provider: "deepseek", fallback: false });
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({ kind: "relationship", title: "윤서와 민호" });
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
        model: "deepseek-v4-pro",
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
      model: "deepseek-v4-flash",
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
      model: "deepseek-v4-flash",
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
      model: "deepseek-v4-flash",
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
      model: "deepseek-v4-flash",
      latencyMs: 1,
    });

    const result = await runExtract(project, source);

    expect(result).toMatchObject({ provider: "deepseek", fallback: false });
    expect(result.candidates.map((c) => c.title)).toEqual(
      expect.arrayContaining(["도현", "루미나드 : 별빛 아카데미"]),
    );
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
      model: "gemini-3.1-pro-preview",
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
