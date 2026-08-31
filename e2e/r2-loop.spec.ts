import { test, expect } from "@playwright/test";
import { createProjectViaApi, openStudio, unlock } from "./helpers";

test.describe("ATLAS R2 daily writing loop", () => {
  test("인증 후 홈은 내 작품으로 보낸다", async ({ page }) => {
    await unlock(page);
    await page.goto("/");
    await expect(page).toHaveURL(/\/projects/, { timeout: 10_000 });
    await expect(page.getByRole("heading", { name: "내 작품", level: 1 })).toBeVisible();
  });

  test("1차 도구는 리본으로 항상 보인다", async ({ page, request }) => {
    const created = await createProjectViaApi(request, "E2E픽스처 문장. 도구 막대.");
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    const toolbar = page.getByTestId("primary-toolbar");
    await expect(toolbar).toBeVisible();
    await expect(toolbar.getByRole("group", { name: "표시 설정" })).toBeVisible();
    await expect(toolbar.getByRole("group", { name: "서식" })).toBeVisible();
    await expect(toolbar.getByRole("group", { name: "저장 지점" })).toBeVisible();
    await expect(toolbar.getByLabel("글꼴")).toBeVisible();
    await expect(toolbar.getByRole("button", { name: "B", exact: true })).toBeVisible();
    await expect(toolbar.getByRole("button", { name: "지금 저장 지점 남기기" })).toBeVisible();
    await expect(toolbar.getByRole("button", { name: "복원" })).toBeVisible();
    await expect(toolbar.getByRole("combobox", { name: "복원할 원고 버전" })).toBeVisible();
    await expect(page.getByRole("dialog", { name: "표시 설정" })).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "서식" })).toHaveCount(0);
    await expect(page.getByRole("dialog", { name: "저장 지점" })).toHaveCount(0);
  });

  test("제품 소개는 랜딩만 연다", async ({ page }) => {
    await unlock(page);
    await page.goto("/intro");
    await expect(page.locator("h1")).toBeVisible({ timeout: 15_000 });
  });
});
