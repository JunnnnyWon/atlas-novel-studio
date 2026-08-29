import { describe, expect, it } from "vitest";
import { paginateBy } from "./cursor-page";
import { buildLongSerialFixture } from "./long-serial-fixture";
import { hasManuscriptBody, mergeLoadedChapter, toProjectMetadata } from "./project-view";
import { approvedCanonAt, knowledgeSlice, relationshipSlice } from "./temporal-canon";
import { serialAskContextBlock, serialContextUsesFullBodies } from "./serial-summaries";

describe("project metadata view", () => {
  it("strips manuscript bodies from GET-shaped metadata", () => {
    const fixture = buildLongSerialFixture({ chapters: 8, charsPerChapter: 200, canonCount: 4, sourceCount: 2 });
    const metadata = toProjectMetadata(fixture);
    expect(hasManuscriptBody(metadata)).toBe(false);
    expect(metadata.manuscripts[3]?.content).toBeUndefined();
    expect(metadata.manuscripts[3]?.characterCount).toBe(200);
    expect(metadata.manuscripts.some((chapter) => typeof chapter.content === "string")).toBe(false);
    expect(metadata.sources).toEqual([]);
    expect(metadata.candidates).toEqual([]);
  });

  it("keeps chapter list cursors stable when items are inserted after the cursor", () => {
    const items = Array.from({ length: 6 }, (_, order) => ({ id: `c${order}`, order }));
    const first = paginateBy(items, null, (item) => ({ sort: item.order, id: item.id }), 2);
    const withInsert = [{ id: "c-new", order: -1 }, ...items];
    const second = paginateBy(withInsert, first.nextCursor, (item) => ({ sort: item.order, id: item.id }), 2);
    expect(first.items.map((item) => item.id)).toEqual(["c0", "c1"]);
    expect(second.items.map((item) => item.id)).toEqual(["c2", "c3"]);
  });

  it("loads only the requested chapter body after a switch merge", () => {
    const fixture = buildLongSerialFixture({ chapters: 6, charsPerChapter: 40, canonCount: 0, sourceCount: 0 });
    const metadata = toProjectMetadata(fixture);
    const loaded = mergeLoadedChapter(metadata, fixture.manuscripts[4], true);
    const withBodies = loaded.manuscripts.filter((chapter) => typeof chapter.content === "string");
    expect(withBodies.map((chapter) => chapter.id)).toEqual(["chapter-5"]);
    expect(loaded.manuscripts[0]?.content).toBeUndefined();
  });
});

describe("temporal canon", () => {
  it("does not treat a later-only fact as current at an earlier chapter", () => {
    const fixture = buildLongSerialFixture({ chapters: 4, charsPerChapter: 40, canonCount: 0, sourceCount: 0 });
    fixture.candidates = [
      {
        id: "early",
        kind: "setting",
        title: "기록관",
        statement: "1화부터 기록관이 있다.",
        tags: [],
        confidence: 1,
        confidenceSource: "local",
        evidence: [],
        status: "approved",
        origin: "local",
        createdAt: 1,
        updatedAt: 1,
        validFromChapterOrder: 0,
      },
      {
        id: "late",
        kind: "setting",
        title: "배신",
        statement: "20화에서만 드러나는 배신이다.",
        tags: [],
        confidence: 1,
        confidenceSource: "local",
        evidence: [],
        status: "approved",
        origin: "local",
        createdAt: 2,
        updatedAt: 2,
        validFromChapterOrder: 19,
        revealedAtChapterOrder: 19,
      },
    ];
    expect(approvedCanonAt(fixture, 11).map((item) => item.id)).toEqual(["early"]);
    expect(approvedCanonAt(fixture, 19).map((item) => item.id).sort()).toEqual(["early", "late"]);
  });

  it("drops superseded relationship statements after the replacement becomes valid", () => {
    const fixture = buildLongSerialFixture({ chapters: 4, charsPerChapter: 40, canonCount: 0, sourceCount: 0 });
    fixture.candidates = [
      {
        id: "rel-old",
        kind: "relationship",
        title: "세린 ↔ 카엘",
        statement: "두 사람은 동료다.",
        tags: [],
        confidence: 1,
        confidenceSource: "local",
        evidence: [],
        status: "approved",
        origin: "local",
        createdAt: 1,
        updatedAt: 1,
        validFromChapterOrder: 0,
      },
      {
        id: "rel-new",
        kind: "relationship",
        title: "세린 ↔ 카엘",
        statement: "두 사람은 적이 되었다.",
        tags: [],
        confidence: 1,
        confidenceSource: "local",
        evidence: [],
        status: "approved",
        origin: "local",
        createdAt: 2,
        updatedAt: 2,
        validFromChapterOrder: 12,
        supersedesCanonId: "rel-old",
      },
    ];
    expect(relationshipSlice(fixture, 5).map((item) => item.id)).toEqual(["rel-old"]);
    expect(relationshipSlice(fixture, 12).map((item) => item.id)).toEqual(["rel-new"]);
  });

  it("slices character knowledge before and after a reveal", () => {
    const fixture = buildLongSerialFixture({ chapters: 4, charsPerChapter: 40, canonCount: 0, sourceCount: 0 });
    fixture.candidates = [{
      id: "know",
      kind: "knowledge",
      title: "협약",
      statement: "세린은 비밀 협약을 안다.",
      tags: [],
      confidence: 1,
      confidenceSource: "local",
      evidence: [],
      status: "approved",
      origin: "local",
      createdAt: 1,
      updatedAt: 1,
      validFromChapterOrder: 3,
      revealedAtChapterOrder: 3,
      knownByCharacterIds: ["세린"],
    }];
    expect(knowledgeSlice(fixture, { throughChapterOrder: 1, characterId: "세린" })).toEqual([]);
    expect(knowledgeSlice(fixture, { throughChapterOrder: 3, characterId: "세린" }).map((item) => item.id)).toEqual(["know"]);
    expect(knowledgeSlice(fixture, { throughChapterOrder: 3, characterId: "카엘" })).toEqual([]);
  });

  it("does not treat needs_revalidation as a grounded fact", () => {
    const fixture = buildLongSerialFixture({ chapters: 2, charsPerChapter: 20, canonCount: 0, sourceCount: 0 });
    fixture.candidates = [{
      id: "warn",
      kind: "setting",
      title: "경고",
      statement: "재확인이 필요한 설정이다.",
      tags: [],
      confidence: 1,
      confidenceSource: "local",
      evidence: [],
      status: "needs_revalidation",
      origin: "local",
      createdAt: 1,
      updatedAt: 1,
      validFromChapterOrder: 0,
    }];
    expect(approvedCanonAt(fixture, 0)).toEqual([]);
  });
});

describe("serial summaries", () => {
  it("does not put every chapter body into ask context", () => {
    const fixture = buildLongSerialFixture({ chapters: 30, charsPerChapter: 120, canonCount: 0, sourceCount: 0 });
    const block = serialAskContextBlock(fixture, 20);
    expect(serialContextUsesFullBodies(block, fixture)).toBe(false);
    expect(block).toContain("[작품 요약]");
    expect(block).toContain("[아크 요약");
    expect(block).toContain("21화");
    expect(fixture.manuscripts[20]?.summary?.sourceVersions[0]?.version).toBe(1);
  });
});
