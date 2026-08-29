import { describe, expect, it } from "vitest";
import { locateExcerpt } from "./excerpt-locate";

describe("excerpt locate", () => {
  it("prefers span offsets when they still match", () => {
    const plain = "앞문장. 세린은 문을 열었다. 뒷문장.";
    const excerpt = "세린은 문을 열었다.";
    const start = plain.indexOf(excerpt);
    expect(locateExcerpt(plain, excerpt, { start, end: start + excerpt.length })).toEqual({
      start,
      end: start + excerpt.length,
    });
  });

  it("falls back near a stale hint then to the first match", () => {
    const plain = "같은 문장. 같은 문장.";
    const excerpt = "같은 문장.";
    expect(locateExcerpt(plain, excerpt, { start: 7 })?.start).toBe(7);
    expect(locateExcerpt(plain, excerpt, { start: 8 })?.start).toBe(7);
    expect(locateExcerpt(plain, excerpt)?.start).toBe(0);
    expect(locateExcerpt(plain, "없는 문장")).toBeNull();
  });
});
