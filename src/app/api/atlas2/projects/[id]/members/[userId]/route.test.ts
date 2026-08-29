import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listProjectMembers: vi.fn(async () => [{ id: "u1", email: "owner@example.com", displayName: "소유자", role: "owner" }]),
  inviteProjectMember: vi.fn(async () => ({ id: "inv1", email: "writer@example.com", role: "writer" })),
  removeProjectMember: vi.fn(),
  updateProjectMemberRole: vi.fn(),
  hasAtlas2Postgres: vi.fn(() => true),
  projectRoleForUser: vi.fn(async () => "owner"),
}));

vi.mock("@/lib/atlas2/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/atlas2/store")>();
  return {
    ...actual,
    listProjectMembers: mocks.listProjectMembers,
    inviteProjectMember: mocks.inviteProjectMember,
    removeProjectMember: mocks.removeProjectMember,
    updateProjectMemberRole: mocks.updateProjectMemberRole,
    hasAtlas2Postgres: mocks.hasAtlas2Postgres,
    projectRoleForUser: mocks.projectRoleForUser,
  };
});

import { GET, POST } from "../route";
import { DELETE } from "./route";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.hasAtlas2Postgres.mockReturnValue(true);
  mocks.projectRoleForUser.mockResolvedValue("owner");
  delete process.env.ATLAS_BETA_ACCESS_TOKEN;
  delete process.env.DATABASE_URL;
});

describe("atlas2 members API", () => {
  it("lets the owner list members when postgres is on", async () => {
    const response = await GET(new Request("http://atlas.test/api/atlas2/projects/p1/members"), {
      params: Promise.resolve({ id: "p1" }),
    });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.membershipsEnabled).toBe(true);
    expect(body.members).toHaveLength(1);
  });

  it("returns last-owner 409 when removing the only owner", async () => {
    mocks.removeProjectMember.mockRejectedValueOnce(new Error("last-owner"));
    const response = await DELETE(new Request("http://atlas.test/api/atlas2/projects/p1/members/u1", { method: "DELETE" }), {
      params: Promise.resolve({ id: "p1", userId: "u1" }),
    });
    await expect(response.json()).resolves.toMatchObject({ error: "프로젝트에는 최소 한 명의 소유자가 필요합니다." });
    expect(response.status).toBe(409);
  });

  it("forbids writer invites", async () => {
    mocks.projectRoleForUser.mockResolvedValue("writer");
    const response = await POST(new Request("http://atlas.test/api/atlas2/projects/p1/members", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "a@b.com", role: "viewer" }),
    }), { params: Promise.resolve({ id: "p1" }) });
    expect(response.status).toBe(403);
    expect(mocks.inviteProjectMember).not.toHaveBeenCalled();
  });
});
