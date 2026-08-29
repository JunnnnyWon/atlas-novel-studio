import { describe, expect, it } from "vitest";
import { continueHref, parseLastStudio } from "./last-studio";

describe("last opened studio", () => {
  it("reads project and chapter from storage JSON", () => {
    expect(parseLastStudio(`{"projectId":"p1","chapterId":"c2"}`)).toEqual({ projectId: "p1", chapterId: "c2" });
    expect(parseLastStudio("{not json")).toBeNull();
    expect(parseLastStudio(`{"projectId":""}`)).toBeNull();
  });

  it("builds the continue-writing route", () => {
    expect(continueHref({ projectId: "p1", chapterId: "c9" })).toBe("/w/p1/c9");
    expect(continueHref(null, "p2", "c1")).toBe("/w/p2/c1");
    expect(continueHref(null)).toBe("/projects");
  });
});
