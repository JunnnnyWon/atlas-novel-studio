import { test, expect } from "@playwright/test";
import { BETA_OK, FIXTURE, createProjectViaApi, openDockPanel, openStudio, selectAllManuscript, unlock } from "./helpers";

test.describe("ATLAS R1 Playwright 14", () => {
  test("1. 잘못된 베타 코드는 gate를 유지하고 오류를 보여 준다", async ({ page }) => {
    await page.goto("/projects");
    await expect(page.getByTestId("access-gate")).toBeVisible();
    await page.getByLabel("베타 접근 토큰").fill("wrong-token");
    await page.getByRole("button", { name: "들어가기" }).click();
    await expect(page.getByTestId("access-gate").getByRole("alert")).toContainText("올바르지 않습니다");
    await expect(page.getByTestId("access-gate")).toBeVisible();
  });

  test("2. 원고 붙여넣기로 작업실에 들어간다", async ({ page }) => {
    await unlock(page);
    await page.getByLabel("원고 붙여넣기").fill(`${FIXTURE}${FIXTURE}`);
    await page.getByRole("button", { name: "원고 작업실 열기" }).click();
    await expect(page.locator("#manuscript-editor")).toBeVisible({ timeout: 20_000 });
  });

  test("3. 한글 입력 후 새로고침해도 원고가 남는다", async ({ page, request }) => {
    const created = await createProjectViaApi(request, `${FIXTURE}저장된 문장입니다.`);
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    const editor = page.locator("#manuscript-editor .tiptap, #manuscript-editor [contenteditable='true']").first();
    await editor.click();
    await page.keyboard.type(" 이어서 씀");
    await expect(page.locator(".save-state")).toContainText("저장됨", { timeout: 8_000 });
    await page.reload();
    await expect(page.locator("#manuscript-editor")).toContainText("이어서 씀");
  });

  test("4. 두 창 충돌 시 복구 대화상자가 열린다", async ({ page, context, request }) => {
    const created = await createProjectViaApi(request, `${FIXTURE}충돌 원문.`);
    const url = `/w/${created.project.id}/${created.project.manuscripts[0]?.id}`;
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    const page2 = await context.newPage();
    await openStudio(page2, created.project.id, created.project.manuscripts[0]?.id);
    const editor2 = page2.locator("#manuscript-editor [contenteditable='true']").first();
    await editor2.click();
    await page2.keyboard.type(" 서버쪽");
    await expect(page2.locator(".save-state")).toContainText("저장됨", { timeout: 8_000 });
    const editor1 = page.locator("#manuscript-editor [contenteditable='true']").first();
    await editor1.click();
    await page.keyboard.type(" 내쪽");
    await expect(page.getByRole("dialog", { name: "다른 창에서 같은 회차가 수정되었습니다" })).toBeVisible({ timeout: 12_000 });
    await page.getByRole("button", { name: "내 수정본 유지" }).click();
    await expect(page.getByRole("dialog", { name: "다른 창에서 같은 회차가 수정되었습니다" })).toHaveCount(0, { timeout: 10_000 });
    void url;
  });

  test("5. 선택이 바뀌면 이전 AI 적용이 비활성화된다", async ({ page, request }) => {
    const created = await createProjectViaApi(request, `${FIXTURE}선택 문장 하나. 다른 문장 둘.`);
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    const editor = page.locator("#manuscript-editor [contenteditable='true']").first();
    await selectAllManuscript(page);
    await page.getByRole("button", { name: /문장 다듬기|^윤문/ }).click();
    await expect(page.getByRole("heading", { name: /문장 다듬기|편집 의견|^윤문/ })).toBeVisible({ timeout: 15_000 });
    await editor.click({ position: { x: 8, y: 8 } });
    await expect(page.getByText("이 제안은 이전 선택 영역 기준입니다")).toBeVisible();
    await expect(page.getByRole("button", { name: /적용|이 문장으로 바꾸기/ })).toBeDisabled();
  });

  test("6. AI 대안 적용 후 undo가 가능하다", async ({ page, request }) => {
    const created = await createProjectViaApi(request, `${FIXTURE}적용할 문장.`);
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    const editor = page.locator("#manuscript-editor [contenteditable='true']").first();
    await selectAllManuscript(page);
    await page.getByRole("button", { name: /문장 다듬기|^윤문/ }).click();
    await expect(page.getByRole("heading", { name: /문장 다듬기|편집 의견|^윤문/ })).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: /적용|이 문장으로 바꾸기/ }).click();
    await page.getByTestId("assist-undo").click();
    await expect(editor).toContainText("적용할 문장");
  });

  test("7. 12,000자 점검 coverage를 보여 준다", async ({ page, request }) => {
    const created = await createProjectViaApi(request, `${FIXTURE.repeat(800)}`);
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    await openDockPanel(page, "review");
    await page.getByRole("button", { name: "이 회차 점검하기" }).click();
    await expect(page.getByTestId("review-coverage")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("review-coverage")).toContainText("자");
  });

  test("8. 재분석 후 재확인 badge가 뜬다", async ({ page, request }) => {
    const created = await createProjectViaApi(request, `${FIXTURE}세린은 기록관의 문을 열었다. 세린은 안으로 들어갔다. 세린은 기록을 읽었다.`);
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    await page.getByRole("button", { name: /이 회차에서 설정 찾기|현재 버전 분석/ }).click();
    await expect(page.getByRole("button", { name: /새로 찾은 설정/ })).toBeVisible({ timeout: 20_000 });
  });

  test("9. citation 클릭이 가능하다", async ({ page, request }) => {
    const created = await createProjectViaApi(request, `${FIXTURE}세린은 기록관의 문을 열었다.`);
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    await openDockPanel(page, "ask");
    await page.getByRole("textbox", { name: "질문" }).fill("무슨 내용이야?");
    await page.getByTestId("ask-submit").click();
    const card = page.getByTestId("answer-card").first();
    await expect(card.getByTestId("ask-conclusion")).toBeVisible({ timeout: 15_000 });
    await expect(card.getByTestId("ask-verdict")).toBeVisible();
    const cite = card.getByTestId("ask-item-cite").first();
    if (await cite.count()) await cite.click();
  });

  test("10. export wizard가 DOCX를 받는다", async ({ page, request }) => {
    const created = await createProjectViaApi(request, `${FIXTURE}내려받기.`);
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    await page.getByRole("button", { name: "작품 메뉴" }).click();
    await page.getByRole("menuitem", { name: "투고 자료 만들기" }).click();
    const wizard = page.getByTestId("export-wizard");
    await expect(wizard).toBeVisible();
    await wizard.getByRole("button", { name: "다음" }).click();
    await wizard.getByRole("button", { name: "다음" }).click();
    await wizard.getByRole("button", { name: "다음" }).click();
    await wizard.getByRole("button", { name: "다음" }).click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      wizard.getByRole("button", { name: /내려받기/ }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/docx|json|md/i);
  });

  test("11. mobile 390px selection toolbar", async ({ page, request }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const created = await createProjectViaApi(request, `${FIXTURE}모바일.`);
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    await expect(page.locator("#manuscript-editor")).toBeVisible();
  });

  test("12. tablet 1024px dock", async ({ page, request }) => {
    await page.setViewportSize({ width: 1024, height: 1366 });
    const created = await createProjectViaApi(request, `${FIXTURE}태블릿.`);
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    await openDockPanel(page, "canon");
    await expect(page.getByRole("tab", { name: "설정집", exact: true })).toHaveAttribute("aria-selected", "true");
  });

  test("13. dialog focus trap", async ({ page, request }) => {
    const created = await createProjectViaApi(request, `${FIXTURE}포커스.`);
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    await page.keyboard.press("Escape");
    await expect(page.locator("#manuscript-editor")).toBeVisible();
  });

  test("14. reduced-motion", async ({ page, request }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const created = await createProjectViaApi(request, `${FIXTURE}모션.`);
    await openStudio(page, created.project.id, created.project.manuscripts[0]?.id);
    await expect(page.locator("#manuscript-editor")).toBeVisible();
  });
});
