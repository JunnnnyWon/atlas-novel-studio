import { beforeEach, describe, expect, it } from "vitest";
import { POST } from "./route";

beforeEach(() => {
  delete process.env.ATLAS_BETA_ACCESS_TOKEN;
});

describe("POST /api/atlas2/projects/from-manuscript/preview", () => {
  it("previews a Markdown file without saving a project", async () => {
    const form = new FormData();
    form.append("file", new File(["# 새벽의 기록관\n## 1화 잿빛 지도\n본문입니다."], "draft.md", { type: "text/markdown" }));
    const response = await POST(new Request("http://atlas.test/api/atlas2/projects/from-manuscript/preview", { method: "POST", body: form }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      kind: "md",
      filename: "draft.md",
      suggestedProjectTitle: "새벽의 기록관",
      suggestedChapterTitle: "1화 잿빛 지도",
      suggestionSource: "markdown-heading",
    });
    expect(body.characterCount).toBeGreaterThan(10);
  });

  it("rejects unsupported files before project creation", async () => {
    const form = new FormData();
    form.append("file", new File(["bin"], "draft.exe", { type: "application/octet-stream" }));
    const response = await POST(new Request("http://atlas.test/api/atlas2/projects/from-manuscript/preview", { method: "POST", body: form }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: expect.stringContaining("TXT, MD, DOCX, PDF, HWPX") });
  });

  it("suggests titles for pasted manuscript text before creation", async () => {
    const response = await POST(new Request("http://atlas.test/api/atlas2/projects/from-manuscript/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: "유리 온실의 밤\n비어 있던 화분에서 심장 소리가 났다." }),
    }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      kind: "txt",
      filename: "붙여넣은 원고",
      suggestedProjectTitle: "유리 온실의 밤",
      suggestedChapterTitle: "1화",
      suggestionSource: "first-line",
    });
  });

  it("keeps pasted text with several 화 headings as one chapter and asks for one episode per file", async () => {
    const response = await POST(new Request("http://atlas.test/api/atlas2/projects/from-manuscript/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: "제1화 시작\n도현이 검을 들었다.\n[2화]\n청운관 도포였다." }),
    }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.chapterCount).toBe(1);
    expect(body.suggestedChapterTitle).toBe("1화 시작");
    expect(body.warnings.some((warning: string) => warning.includes("2개") && warning.includes("한 화씩"))).toBe(true);
  });

  it("tells writers how to save a legacy HWP file as HWPX", async () => {
    const form = new FormData();
    form.append("file", new File(["hwp"], "draft.hwp", { type: "application/octet-stream" }));
    const response = await POST(new Request("http://atlas.test/api/atlas2/projects/from-manuscript/preview", { method: "POST", body: form }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: expect.stringContaining("다른 이름으로 저장") });
  });
});
