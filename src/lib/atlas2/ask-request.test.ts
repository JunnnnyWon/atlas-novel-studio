import { describe, expect, it } from "vitest";
import { requestAsk, takePendingAsk } from "./ask-request";

describe("ask request hand-off", () => {
  it("keeps the latest request until the panel takes it once", () => {
    requestAsk({ selection: { chapterId: "c1", start: 0, end: 3, text: "첫 문단" } });
    requestAsk({ selection: { chapterId: "c2", start: 4, end: 9, text: "둘째 문단" }, kind: "scene" });
    expect(takePendingAsk()).toMatchObject({ selection: { chapterId: "c2" }, kind: "scene" });
    expect(takePendingAsk()).toBeNull();
  });
});
