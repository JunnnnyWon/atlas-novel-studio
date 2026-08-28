import { expect, type APIRequestContext, type Page } from "@playwright/test";

export const BETA_OK = "e2e-correct-token";
export const FIXTURE = "E2E픽스처 문장. ";

export async function unlock(page: Page, token = BETA_OK) {
  await page.goto("/projects");
  const gate = page.getByTestId("access-gate");
  if (await gate.count()) {
    await page.getByLabel("베타 접근 토큰").fill(token);
    await page.getByRole("button", { name: "들어가기" }).click();
    await expect(gate).toHaveCount(0, { timeout: 15_000 });
  }
  await expect(page.getByTestId("access-gate")).toHaveCount(0);
}

export async function createProjectViaApi(request: APIRequestContext, content: string, title = "E2E 작품") {
  const response = await request.post("/api/atlas2/projects/from-manuscript", {
    headers: {
      Authorization: `Bearer ${BETA_OK}`,
      "Content-Type": "application/json",
    },
    data: { title, chapterTitle: "1화", content },
  });
  if (!response.ok()) {
    throw new Error(`create project failed ${response.status()}: ${await response.text()}`);
  }
  return response.json() as Promise<{ project: { id: string; manuscripts: Array<{ id: string }> } }>;
}

export async function openStudio(page: Page, projectId: string, chapterId?: string) {
  await unlock(page);
  await page.goto(chapterId ? `/w/${projectId}/${chapterId}` : `/w/${projectId}`);
  await expect(page.locator("#manuscript-editor")).toBeVisible({ timeout: 20_000 });
}
