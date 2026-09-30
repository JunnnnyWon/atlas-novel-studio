import { test, expect } from "@playwright/test";
import { createProjectViaApi, openStudio } from "./helpers";

test.describe("ATLAS R4 submission wizard", () => {
  test("목적 단계에서 공모전·CP·연재·백업을 고른다", async ({ page, request }) => {
    const created = await createProjectViaApi(request, "E2E픽스처 문장. 투고 목적.");
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    await page.getByRole("button", { name: "작품 메뉴" }).click();
    await page.getByRole("menuitem", { name: "투고 자료 만들기" }).click();
    const purpose = page.getByTestId("export-purpose");
    await expect(purpose.getByRole("button", { name: "공모전" })).toBeVisible();
    await expect(purpose.getByRole("button", { name: "CP 검토" })).toBeVisible();
    await expect(purpose.getByRole("button", { name: "연재 제안" })).toBeVisible();
    await expect(purpose.getByRole("button", { name: "전체 백업" })).toBeVisible();
  });

  test("파일 모드 멤버 안내가 보인다", async ({ page, request }) => {
    const created = await createProjectViaApi(request, "E2E픽스처 문장. 멤버.");
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    await page.getByRole("button", { name: "작품 메뉴" }).click();
    await page.getByRole("menuitem", { name: "멤버 및 권한" }).click();
    await expect(page.getByTestId("members-dialog")).toBeVisible();
    await expect(page.getByText("멤버는 서버 작품에서만")).toBeVisible();
  });
});
