import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildLongSerialFixture } from "@/lib/atlas2/long-serial-fixture";

const mocks = vi.hoisted(() => ({
  getChapterRecord: vi.fn(),
}));

vi.mock("@/lib/atlas2/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/atlas2/store")>();
  return {
    ...actual,
    getChapterRecord: mocks.getChapterRecord,
    projectRoleForUser: vi.fn(async () => "owner"),
  };
});

import { GET } from "./route";

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.ATLAS_BETA_ACCESS_TOKEN;
  delete process.env.DATABASE_URL;
});

describe("GET /api/atlas2/projects/:id/manuscripts/:chapterId", () => {
  it("returns only the requested chapter body", async () => {
    const fixture = buildLongSerialFixture({ chapters: 8, charsPerChapter: 60, canonCount: 0, sourceCount: 0 });
    const chapter = fixture.manuscripts[3];
    mocks.getChapterRecord.mockResolvedValue(chapter);

    const response = await GET(new Request("http://atlas.test/api/atlas2/projects/proj_long_serial/manuscripts/chapter-4"), {
      params: Promise.resolve({ id: "proj_long_serial", chapterId: "chapter-4" }),
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.chapter.id).toBe("chapter-4");
    expect(body.chapter.content).toBe(chapter.content);
    expect(body.chapter.content.length).toBe(60);
    expect(body.project).toBeUndefined();
    expect(Object.keys(body)).toEqual(["chapter"]);
  });
});
