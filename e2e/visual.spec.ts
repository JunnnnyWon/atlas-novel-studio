import { test, expect } from "@playwright/test";
import { createProjectViaApi, openStudio, settleProjectsPage, unlock, waitForFonts } from "./helpers";

const viewports = [
  { name: "390", width: 390, height: 844 },
  { name: "768", width: 768, height: 1024 },
  { name: "1024", width: 1024, height: 1366 },
  { name: "1440", width: 1440, height: 900 },
] as const;

const screenshotOptions = {
  fullPage: false,
  maxDiffPixelRatio: 0.03,
  animations: "disabled" as const,
};

test.describe("visual regression", () => {
  for (const viewport of viewports) {
    test(`내 작품 ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await unlock(page);
      await settleProjectsPage(page);
      await expect(page).toHaveScreenshot(`projects-${viewport.name}.png`, screenshotOptions);
    });
  }

  test("원고 기본 1440", async ({ page, request }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const created = await createProjectViaApi(request, "시각 회귀 픽스처.");
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    await waitForFonts(page);
    await expect(page).toHaveScreenshot("manuscript-1440.png", screenshotOptions);
  });
});
