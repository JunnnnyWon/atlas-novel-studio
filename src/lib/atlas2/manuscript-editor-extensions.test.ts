import { describe, expect, it } from "vitest";
import {
  MANUSCRIPT_LINE_HEIGHT_OPTIONS,
  parseManuscriptLineHeight,
} from "./manuscript-editor-extensions";

describe("manuscript line height", () => {
  it("exposes 1 / 1.5 / 2 / 2.5 presets", () => {
    expect([...MANUSCRIPT_LINE_HEIGHT_OPTIONS]).toEqual(["1", "1.5", "2", "2.5"]);
  });

  it("keeps custom values inside 1.0–3.0 at two decimal places", () => {
    expect(parseManuscriptLineHeight("1")).toBe("1");
    expect(parseManuscriptLineHeight("1.5")).toBe("1.5");
    expect(parseManuscriptLineHeight("1.75")).toBe("1.75");
    expect(parseManuscriptLineHeight("1.756")).toBe("1.76");
    expect(parseManuscriptLineHeight("1,9")).toBe("1.9");
  });

  it("rejects empty or out-of-range values", () => {
    expect(parseManuscriptLineHeight("")).toBeNull();
    expect(parseManuscriptLineHeight("abc")).toBeNull();
    expect(parseManuscriptLineHeight("0.9")).toBeNull();
    expect(parseManuscriptLineHeight("3.1")).toBeNull();
  });
});
