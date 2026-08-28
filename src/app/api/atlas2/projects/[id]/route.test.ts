import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@/lib/atlas2/types";
import { buildLongSerialFixture } from "@/lib/atlas2/long-serial-fixture";
import { hasManuscriptBody, toProjectMetadata } from "@/lib/atlas2/project-view";

const mocks = vi.hoisted(() => ({
  getProjectMetadata: vi.fn(),
}));

vi.mock("@/lib/atlas2/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/atlas2/store")>();
  return {
    ...actual,
    getProjectMetadata: mocks.getProjectMetadata,
    projectRoleForUser: vi.fn(async () => "owner"),
  };
});

import { GET } from "./route";

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.ATLAS_BETA_ACCESS_TOKEN;
  delete process.env.DATABASE_URL;
});

describe("GET /api/atlas2/projects/:id", () => {
  it("returns metadata without manuscript bodies", async () => {
    const fixture = buildLongSerialFixture({ chapters: 6, charsPerChapter: 80, canonCount: 2, sourceCount: 1 });
    mocks.getProjectMetadata.mockResolvedValue(toProjectMetadata(fixture) as Project);

    const response = await GET(new Request("http://atlas.test/api/atlas2/projects/proj_long_serial"), {
      params: Promise.resolve({ id: "proj_long_serial" }),
    });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(hasManuscriptBody(body.project)).toBe(false);
    expect(body.project.manuscripts[0].content).toBeUndefined();
    expect(body.project.manuscripts[0].characterCount).toBe(80);
    expect(body.project.candidates).toEqual([]);
  });
});
