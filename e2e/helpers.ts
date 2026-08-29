import { expect, type APIRequestContext, type Page } from "@playwright/test";

export const BETA_OK = "e2e-correct-token";
export const FIXTURE = "E2E픽스처 문장. ";

export async function unlock(page: Page, token = BETA_OK) {
  await page.goto("/projects");
  const gate = page.getByTestId("access-gate");
  const home = page.getByRole("heading", { name: "내 작품", exact: true, level: 1 });
  await expect(gate.or(home)).toBeVisible({ timeout: 15_000 });
  if (await gate.count()) {
    await page.getByLabel("베타 접근 토큰").fill(token);
    await expect(page.getByRole("button", { name: "들어가기" })).toBeEnabled();
    await page.getByRole("button", { name: "들어가기" }).click();
    await expect(gate).toHaveCount(0, { timeout: 15_000 });
  }
  await expect(home).toBeVisible({ timeout: 15_000 });
}

export async function waitForFonts(page: Page) {
  await page.evaluate(() => document.fonts.ready);
}

/** Wait until the projects home is past list spinners so visual shots are stable. */
export async function settleProjectsPage(page: Page) {
  await expect(page.getByRole("heading", { name: "내 작품", exact: true, level: 1 })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("projects-loading")).toHaveCount(0);
  await waitForFonts(page);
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

/** Linux CI does not always turn Meta/Control+A into a ProseMirror selection. */
export async function selectAllManuscript(page: Page) {
  const editor = page.locator("#manuscript-editor [contenteditable='true']").first();
  await editor.waitFor({ state: "visible" });
  await editor.click();
  await page.evaluate(() => window.dispatchEvent(new Event("atlas:select-all")));
  const polish = page.getByRole("button", { name: /문장 다듬기|^윤문/ });
  try {
    await expect(polish).toBeEnabled({ timeout: 2_000 });
    return;
  } catch {
    await editor.press("Control+A");
    await editor.click({ clickCount: 3 });
  }
  await expect(polish).toBeEnabled({ timeout: 8_000 });
}
