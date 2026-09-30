import { test, expect, type Page } from "@playwright/test";
import { createProjectViaApi, openDockPanel, openStudio, settleProjectsPage, unlock, waitForFonts } from "./helpers";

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

async function seedTheme(page: Page, theme: "light" | "dark") {
  await page.addInitScript((next) => {
    window.localStorage.setItem("atlas-studio-theme", next);
    window.localStorage.setItem("atlas-studio-tip-seen", "1");
  }, theme);
}

test.describe("visual regression", () => {
  for (const viewport of viewports) {
    test(`내 작품 ${viewport.name}`, async ({ page }) => {
      await seedTheme(page, "light");
      await page.setViewportSize(viewport);
      await unlock(page);
      await settleProjectsPage(page);
      await expect(page).toHaveScreenshot(`projects-${viewport.name}.png`, screenshotOptions);
    });
  }

  test("내 작품 1440 어두운 화면", async ({ page }) => {
    await seedTheme(page, "dark");
    await page.setViewportSize({ width: 1440, height: 900 });
    await unlock(page);
    await settleProjectsPage(page);
    await expect(page).toHaveScreenshot("projects-1440-dark.png", screenshotOptions);
  });

  test("원고 기본 1440", async ({ page, request }) => {
    await seedTheme(page, "light");
    await page.setViewportSize({ width: 1440, height: 900 });
    const created = await createProjectViaApi(request, "시각 회귀 픽스처.");
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    await waitForFonts(page);
    await expect(page).toHaveScreenshot("manuscript-1440.png", screenshotOptions);
  });

  test("원고 기본 390", async ({ page, request }) => {
    await seedTheme(page, "light");
    await page.setViewportSize({ width: 390, height: 844 });
    const created = await createProjectViaApi(request, "시각 회귀 픽스처.");
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    await waitForFonts(page);
    await expect(page).toHaveScreenshot("manuscript-390.png", screenshotOptions);
  });

  test("원고 도우미 1024", async ({ page, request }) => {
    await seedTheme(page, "light");
    await page.setViewportSize({ width: 1024, height: 1366 });
    const created = await createProjectViaApi(request, "시각 회귀 픽스처.");
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    await openDockPanel(page, "canon");
    await expect(page.getByRole("heading", { name: "설정집" })).toBeVisible();
    await waitForFonts(page);
    await expect(page).toHaveScreenshot("manuscript-dock-1024.png", screenshotOptions);
  });

  test("원고 1440 어두운 화면", async ({ page, request }) => {
    await seedTheme(page, "dark");
    await page.setViewportSize({ width: 1440, height: 900 });
    const created = await createProjectViaApi(request, "시각 회귀 픽스처.");
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    await waitForFonts(page);
    await expect(page).toHaveScreenshot("manuscript-1440-dark.png", screenshotOptions);
  });

  test("원고 표시 설정 1440", async ({ page, request }) => {
    await seedTheme(page, "light");
    await page.setViewportSize({ width: 1440, height: 900 });
    const created = await createProjectViaApi(request, "시각 회귀 픽스처.");
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    await page.getByTestId("primary-toolbar").getByRole("button", { name: /^글자 모양/ }).click();
    await expect(page.getByRole("group", { name: "표시 설정" })).toBeVisible();
    await expect(page.getByLabel("글꼴")).toBeVisible();
    await waitForFonts(page);
    await expect(page).toHaveScreenshot("manuscript-display-1440.png", screenshotOptions);
  });

  test("원고 회차 목록 1440", async ({ page, request }) => {
    await seedTheme(page, "light");
    await page.setViewportSize({ width: 1440, height: 900 });
    const created = await createProjectViaApi(request, "시각 회귀 픽스처.");
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    await openDockPanel(page, "chapters");
    await expect(page.getByTestId("studio-sidebar-toggle")).toHaveAttribute("aria-expanded", "true");
    await waitForFonts(page);
    await expect(page).toHaveScreenshot("manuscript-chapter-menu-1440.png", screenshotOptions);
  });
});
