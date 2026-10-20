import { describe, expect, it } from "vitest";
import { ASK_KINDS, inferAskKind } from "./ask-kinds";

describe("ask kinds", () => {
  it("has the six agreed types", () => {
    expect(ASK_KINDS.map((item) => item.label)).toEqual(["사실 확인", "인물 정리", "누가 무엇을 아는가", "사건 순서", "떡밥·복선 추적", "이 장면 확인"]);
  });

  it.each([
    ["아직 회수되지 않은 복선 있어?", "foreshadow"],
    ["1화부터 사건 순서 정리해줘", "timeline"],
    ["세리아는 아르노의 비밀을 알고 있어?", "knowledge"],
    ["마리엔은 어떤 인물이야?", "character"],
    ["아르노는 공작이야?", "fact"],
  ])("guesses %s → %s", (question, kind) => {
    expect(inferAskKind(question)).toBe(kind);
  });

  it("uses scene when a passage is selected", () => {
    expect(inferAskKind("맞아?", true)).toBe("scene");
  });
});
