import { test, expect } from "@playwright/test";
import { createProjectViaApi, openStudio, unlock } from "./helpers";

test.describe("ATLAS R2 daily writing loop", () => {
  test("인증 후 홈은 내 작품으로 보낸다", async ({ page }) => {
    await unlock(page);
    await page.goto("/");
    await expect(page).toHaveURL(/\/projects/, { timeout: 10_000 });
    await expect(page.getByRole("heading", { name: "내 작품", level: 1 })).toBeVisible();
  });

  test("도구 막대는 서식만 두고 글자 모양과 버전 기록을 한 번에 연다", async ({ page, request }) => {
    const created = await createProjectViaApi(request, "E2E픽스처 문장. 도구 막대.");
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    const toolbar = page.getByTestId("primary-toolbar");
    await expect(toolbar).toBeVisible();
    await expect(toolbar.getByRole("group", { name: "서식" })).toBeVisible();
    await expect(toolbar.getByRole("button", { name: "굵게", exact: true })).toBeVisible();
    await toolbar.getByRole("button", { name: /^글자 모양/ }).click();
    await expect(page.getByRole("group", { name: "표시 설정" })).toBeVisible();
    await expect(page.getByLabel("글꼴")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("group", { name: "표시 설정" })).toHaveCount(0);
    await toolbar.getByRole("button", { name: /버전 기록/ }).click();
    const history = page.getByRole("dialog", { name: "버전 기록" });
    await expect(history).toBeVisible();
    await history.getByRole("button", { name: "지금 버전 저장" }).click();
    await expect(history.getByRole("list", { name: "저장된 버전" }).getByRole("button").first()).toBeVisible({ timeout: 8_000 });
    await expect(history.getByRole("button", { name: "이 버전으로 복원" })).toBeVisible();
  });

  test("버전을 복원하면 본문이 바뀌고 되돌릴 수 있다", async ({ page, request }) => {
    const created = await createProjectViaApi(request, "E2E픽스처 문장. 첫 버전.");
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    const editor = page.locator("#manuscript-editor [contenteditable='true']").first();
    await page.getByTestId("primary-toolbar").getByRole("button", { name: /버전 기록/ }).click();
    const history = page.getByRole("dialog", { name: "버전 기록" });
    await history.getByRole("button", { name: "지금 버전 저장" }).click();
    await expect(history.getByRole("list", { name: "저장된 버전" }).getByRole("button").first()).toBeVisible({ timeout: 8_000 });
    await history.getByRole("button", { name: "닫기" }).click();
    await editor.click();
    await page.keyboard.press("End");
    await page.keyboard.type(" 나중에 쓴 문장.");
    await expect(page.locator(".save-state")).toContainText("저장됨", { timeout: 8_000 });
    await page.getByTestId("primary-toolbar").getByRole("button", { name: /버전 기록/ }).click();
    await history.getByRole("list", { name: "저장된 버전" }).getByRole("button").last().click();
    await expect(history.getByText("첫 버전.")).toBeVisible();
    await history.getByRole("button", { name: "이 버전으로 복원" }).click();
    await expect(history).toHaveCount(0);
    await expect(editor).not.toContainText("나중에 쓴 문장");
    await page.getByTestId("restore-undo").click();
    await expect(editor).toContainText("나중에 쓴 문장");
  });

  test("제품 소개는 랜딩만 연다", async ({ page }) => {
    await unlock(page);
    await page.goto("/intro");
    await expect(page.locator("h1")).toBeVisible({ timeout: 15_000 });
  });
});
