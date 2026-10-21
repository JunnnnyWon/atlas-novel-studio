import { expect, test } from "@playwright/test";
import { BETA_OK, createProjectViaApi, openDockPanel, openStudio } from "./helpers";

const auth = { Authorization: `Bearer ${BETA_OK}`, "Content-Type": "application/json" };
const SECOND_BODY = "2화 원고 본문입니다. 회차를 옮겨도 이 글은 지워지면 안 됩니다.";

/**
 * Incident 2026-10-21: switching episodes before the episode body arrived
 * autosaved an empty editor over the real manuscript.
 * Repro: slow down GET for the target episode longer than the 1.2s autosave.
 */
test("회차 본문이 늦게 와도 빈 글로 덮어쓰지 않는다", async ({ page, request }) => {
  const created = await createProjectViaApi(request, "1화 원고 본문입니다.", "빈 저장 재현");
  const projectId = created.project.id;
  const firstId = created.project.manuscripts[0]!.id;

  const added = await request.post(`/api/atlas2/projects/${projectId}/manuscripts`, { headers: auth, data: { title: "2화" } });
  expect(added.ok()).toBe(true);
  const secondId = ((await added.json()) as { chapter: { id: string; version: number } }).chapter.id;
  const seeded = await request.patch(`/api/atlas2/projects/${projectId}/manuscripts/${secondId}`, {
    headers: auth,
    data: { baseVersion: 1, title: "2화", content: SECOND_BODY },
  });
  expect(seeded.ok()).toBe(true);

  await openStudio(page, projectId, firstId);

  const emptySaves: string[] = [];
  page.on("request", (req) => {
    if (req.method() !== "PATCH" || !req.url().includes(`/manuscripts/${secondId}`)) return;
    const body = req.postDataJSON() as { content?: string } | null;
    if (body && body.content === "") emptySaves.push(req.url());
  });
  await page.route(`**/api/atlas2/projects/${projectId}/manuscripts/${secondId}`, async (route) => {
    if (route.request().method() === "GET") await new Promise((resolve) => setTimeout(resolve, 3_000));
    await route.continue();
  });

  await openDockPanel(page, "chapters");
  await page.getByTestId("chapter-list-body").locator("button.chapter-item[title='2화']").click();

  // Body arrives after 3s; the editor must then show it.
  await expect(page.locator("#manuscript-editor")).toContainText(SECOND_BODY, { timeout: 10_000 });
  // Give autosave a full cycle after the switch.
  await page.waitForTimeout(2_500);

  expect(emptySaves).toEqual([]);
  const stored = await request.get(`/api/atlas2/projects/${projectId}/manuscripts/${secondId}`, { headers: auth });
  expect(((await stored.json()) as { chapter: { content: string } }).chapter.content).toBe(SECOND_BODY);
});
