import { describe, expect, it } from "vitest";
import { GENRE_PRESETS, genrePresetLabels, inferGenrePreset } from "./atlas-genre-presets";

describe("atlas genre presets", () => {
  it("infers fantasy without adding BL or women-oriented tags", () => {
    const preset = inferGenrePreset("탑을 오르는 마법사가 사라진 스승의 일지를 발견하는 판타지");

    expect(preset.id).toBe("fantasy");
    expect(preset.label).toBe("판타지");
    expect(preset.defaultTags).toContain("판타지");
    expect(preset.defaultTags).not.toContain("BL");
    expect(preset.defaultTags).not.toContain("여성향");
  });

  it("infers BL as a demo-compatible genre without making it the default", () => {
    const preset = inferGenrePreset("죽기 전에 너를 의심해야 했다는 후회에서 시작하는 여성향 BL 회귀 미스터리");

    expect(preset.id).toBe("bl");
    expect(preset.defaultTags).toEqual(expect.arrayContaining(["BL", "여성향"]));
  });

  it("keeps a romance or mystery fallback generic for unknown topics", () => {
    const preset = inferGenrePreset("비밀스러운 편지에서 시작하는 장편 웹소설");

    expect(["romance", "mystery"]).toContain(preset.id);
    expect(genrePresetLabels()).toContain("판타지");
    expect(genrePresetLabels()).toContain("BL");
  });

  it("defines foreshadowing density and payoff timing by genre", () => {
    const mystery = inferGenrePreset("알리바이와 단서가 얽힌 미스터리 스릴러");
    const fantasy = inferGenrePreset("마법 왕국의 금기를 추적하는 판타지");

    expect(mystery.foreshadowing).toMatchObject({
      density: "high",
      maxSetupToPayoffEpisodes: 4
    });
    expect(fantasy.foreshadowing).toMatchObject({
      density: "medium",
      maxSetupToPayoffEpisodes: 8
    });
  });

  it("defines advanced planning rubric criteria for every genre preset", () => {
    expect(GENRE_PRESETS.length).toBeGreaterThan(0);

    for (const preset of GENRE_PRESETS) {
      expect(preset.planningRubric.length).toBeGreaterThanOrEqual(4);
      for (const item of preset.planningRubric) {
        expect(item.criterion).toMatch(/\S/);
        expect(item.strongSignal).toMatch(/\S/);
        expect(item.riskSignal).toMatch(/\S/);
        expect(item.revisionPrompt).toMatch(/\S/);
      }
    }

    const mystery = GENRE_PRESETS.find((preset) => preset.id === "mystery");
    const fantasy = GENRE_PRESETS.find((preset) => preset.id === "fantasy");

    expect(mystery?.planningRubric.map((item) => item.criterion)).toEqual(
      expect.arrayContaining(["공정한 단서 설계", "용의자 동기와 알리바이"])
    );
    expect(fantasy?.planningRubric.map((item) => item.criterion)).toEqual(
      expect.arrayContaining(["세계관 규칙의 비용", "성장 보상의 단계"])
    );
  });
});
