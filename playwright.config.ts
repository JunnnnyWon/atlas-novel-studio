import { defineConfig, devices } from "@playwright/test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dataDir = mkdtempSync(join(tmpdir(), "atlas2-e2e-"));
const port = Number(process.env.ATLAS_E2E_PORT || 4173);
const baseURL = process.env.ATLAS_E2E_BASE_URL || `http://127.0.0.1:${port}`;

/**
 * Visual pixel diff: maxDiffPixelRatio 0.03 (3%).
 * Snapshots are committed per OS (`*-linux.png` in CI Playwright container).
 * Do not attach raw manuscript bodies to reports.
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: {
    toHaveScreenshot: { maxDiffPixelRatio: 0.03 },
  },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: process.env.ATLAS_E2E_BASE_URL ? undefined : {
    command: `npx next dev -p ${port}`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    env: {
      ...process.env,
      PORT: String(port),
      ATLAS_BETA_ACCESS_TOKEN: "e2e-correct-token",
      ATLAS2_DATA_DIR: dataDir,
      ATLAS2_E2E_STUB: "1",
      DATABASE_URL: "",
    },
  },
  projects: [
    { name: "chromium", testIgnore: /visual\.spec\.ts/, use: { ...devices["Desktop Chrome"] } },
    {
      name: "visual",
      testMatch: /visual\.spec\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
