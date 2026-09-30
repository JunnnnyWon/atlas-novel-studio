import { test, expect } from "@playwright/test";
import { BETA_OK, createProjectViaApi, openDockPanel, openStudio } from "./helpers";

test.describe("spec close leftovers", () => {
  test("개요를 바꾸면 닫기 전에 확인한다", async ({ page, request }) => {
    const created = await createProjectViaApi(request, "E2E픽스처 문장. 개요 dirty.");
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    await openDockPanel(page, "overview");
    await page.getByRole("textbox", { name: "작품 제목" }).fill("바뀐 제목");
    await expect(page.getByTestId("overview-dirty")).toBeVisible();
    await page.getByRole("button", { name: "도우미 닫기" }).first().click();
    const guard = page.getByRole("alertdialog", { name: /저장하지 않은 개요/ });
    await expect(guard).toBeVisible();
    await guard.getByRole("button", { name: "계속 고치기" }).click();
    await expect(guard).toHaveCount(0);
    await expect(page.getByTestId("overview-dirty")).toBeVisible();
  });

  test("이웃 회차 합치기 버튼이 보인다", async ({ page, request }) => {
    const created = await createProjectViaApi(request, "E2E픽스처 문장. 합치기.");
    await request.post(`/api/atlas2/projects/${created.project.id}/manuscripts`, {
      headers: { Authorization: `Bearer ${BETA_OK}`, "Content-Type": "application/json" },
      data: { title: "2화" },
    });
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    await openDockPanel(page, "chapters");
    await page.getByRole("button", { name: /회차 메뉴$/ }).first().click();
    await expect(page.getByTestId("merge-next-chapter")).toBeVisible();
    await expect(page.getByTestId("merge-next-chapter")).toBeEnabled();
  });

  test("제안 수락 전에는 원고가 그대로다", async ({ page, request }) => {
    const created = await createProjectViaApi(request, "E2E픽스처 문장. 노트.");
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    await expect(page.locator("#manuscript-editor")).toContainText("E2E픽스처 문장. 노트.");
  });
});
