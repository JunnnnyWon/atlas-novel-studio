import { test, expect } from "@playwright/test";
import { BETA_OK, createProjectViaApi, openStudio } from "./helpers";

test.describe("spec close leftovers", () => {
  test("개요를 바꾸면 닫기 전에 확인한다", async ({ page, request }) => {
    const created = await createProjectViaApi(request, "E2E픽스처 문장. 개요 dirty.");
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    await page.getByRole("tab", { name: "개요" }).click();
    await page.getByRole("textbox", { name: "작품 제목" }).fill("바뀐 제목");
    await expect(page.getByTestId("overview-dirty")).toBeVisible();
    page.once("dialog", (dialog) => {
      expect(dialog.message()).toContain("저장하지 않은 개요");
      void dialog.dismiss();
    });
    await page.locator(".studio-dock-scrim").click();
    await expect(page.getByTestId("overview-dirty")).toBeVisible();
  });

  test("이웃 회차 합치기 버튼이 보인다", async ({ page, request }) => {
    const created = await createProjectViaApi(request, "E2E픽스처 문장. 합치기.");
    await request.post(`/api/atlas2/projects/${created.project.id}/manuscripts`, {
      headers: { Authorization: `Bearer ${BETA_OK}`, "Content-Type": "application/json" },
      data: { title: "2화" },
    });
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    await expect(page.getByTestId("merge-next-chapter").first()).toBeVisible();
  });

  test("제안 수락 전에는 원고가 그대로다", async ({ page, request }) => {
    const created = await createProjectViaApi(request, "E2E픽스처 문장. 노트.");
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    await expect(page.getByTestId("manuscript-notes")).toBeVisible();
    await expect(page.locator("#manuscript-editor")).toContainText("E2E픽스처 문장. 노트.");
  });
});
