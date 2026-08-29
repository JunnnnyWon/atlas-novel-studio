import { test, expect } from "@playwright/test";
import { createProjectViaApi, openStudio, unlock } from "./helpers";

test.describe("ATLAS R2 daily writing loop", () => {
  test("인증 후 홈은 내 작품으로 보낸다", async ({ page }) => {
    await unlock(page);
    await page.goto("/");
    await expect(page).toHaveURL(/\/projects/, { timeout: 10_000 });
    await expect(page.getByRole("heading", { name: "내 작품", level: 1 })).toBeVisible();
  });

  test("1차 도구는 여섯 개 이하이다", async ({ page, request }) => {
    const created = await createProjectViaApi(request, "E2E픽스처 문장. 도구 막대.");
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    const toolbar = page.getByTestId("primary-toolbar");
    await expect(toolbar).toBeVisible();
    const controls = toolbar.locator(":scope > .manuscript-toolbar-group button, :scope > button");
    await expect(controls).toHaveCount(6);
  });

  test("제품 소개는 랜딩만 연다", async ({ page }) => {
    await unlock(page);
    await page.goto("/intro");
    await expect(page.locator("h1")).toBeVisible({ timeout: 15_000 });
  });
});
