import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  id: 0,
  saveProject: vi.fn(async <T>(project: T) => project),
}));

vi.mock("@/lib/atlas2/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/atlas2/store")>();
  return {
    ...actual,
    newId: (prefix: string) => `${prefix}-${++mocks.id}`,
    saveProject: mocks.saveProject,
  };
});

import { POST } from "./route";

beforeEach(() => {
  mocks.id = 0;
  mocks.saveProject.mockClear();
  delete process.env.ATLAS_BETA_ACCESS_TOKEN;
});

describe("POST /api/atlas2/projects/from-manuscript", () => {
  it("creates a manuscript project from pasted text without running analysis", async () => {
    const response = await POST(new Request("http://atlas.test/api/atlas2/projects/from-manuscript", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "온실의 밤", chapterTitle: "1화", content: "작가가 직접 쓴 첫 원고입니다." }),
    }));
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.project).toMatchObject({ title: "온실의 밤", creationMode: "manuscript", sources: [], candidates: [] });
    expect(body.project.manuscripts[0]).toMatchObject({ title: "1화", content: "작가가 직접 쓴 첫 원고입니다.", version: 1 });
  });

  it("accepts a Markdown manuscript file and uses its H1 as the project title", async () => {
    const form = new FormData();
    form.append("file", new File(["# 첫 장\n비가 내렸다."], "비의 기록.md", { type: "text/markdown" }));
    const response = await POST(new Request("http://atlas.test/api/atlas2/projects/from-manuscript", { method: "POST", body: form }));
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.project.title).toBe("첫 장");
    expect(body.project.manuscripts[0].title).toBe("1화");
    expect(body.project.manuscripts[0].content).toContain("비가 내렸다");
  });

  it("rejects unsupported manuscript files", async () => {
    const form = new FormData();
    form.append("file", new File(["binary"], "원고.exe", { type: "application/octet-stream" }));
    const response = await POST(new Request("http://atlas.test/api/atlas2/projects/from-manuscript", { method: "POST", body: form }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: expect.stringContaining("TXT, MD, DOCX, PDF, HWPX") });
    expect(mocks.saveProject).not.toHaveBeenCalled();
  });

  it("asks writers to re-save legacy HWP files as HWPX", async () => {
    const form = new FormData();
    form.append("file", new File(["binary"], "원고.hwp", { type: "application/octet-stream" }));
    const response = await POST(new Request("http://atlas.test/api/atlas2/projects/from-manuscript", { method: "POST", body: form }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: expect.stringContaining("다른 이름으로 저장") });
    expect(mocks.saveProject).not.toHaveBeenCalled();
  });

  it("keeps a pasted 1화-5화 manuscript whole as one chapter (no automatic splitting)", async () => {
    const content = ["1화", "도현이 마왕과 마주 섰다.", "2화", "청운관 문하생이었다.", "3화", "검을 찾았다.", "4화", "유진이 불렀다.", "5화", "검은 안개이다."].join("\n\n");
    const response = await POST(new Request("http://atlas.test/api/atlas2/projects/from-manuscript", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "탑에서 만난 마왕과 함께 돌아왔다", chapterTitle: "5화", content }),
    }));
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.project.manuscripts).toHaveLength(1);
    expect(body.project.manuscripts[0].title).toBe("5화");
    expect(body.project.manuscripts[0].content).toBe(content);
  });
});
