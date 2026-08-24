import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { ATLAS_OWNER_E2E_SCENARIO, buildE2eSmokeRequests } from "./atlas-e2e-scenarios";

describe("atlas e2e scenarios", () => {
  it("defines the owner-mode end-to-end smoke flow from topic to export and feedback", () => {
    expect(ATLAS_OWNER_E2E_SCENARIO.map((step) => step.id)).toEqual([
      "health",
      "project-start",
      "source-import",
      "context-query",
      "agent-review",
      "scene-lab",
      "export-package",
      "feedback"
    ]);
  });

  it("builds scoped localhost smoke requests without login assumptions", () => {
    const requests = buildE2eSmokeRequests("http://localhost:3000", {
      tenantId: "writer-a",
      workspaceId: "novel-1"
    });

    expect(requests[1]).toMatchObject({
      id: "project-start",
      url: "http://localhost:3000/api/project/start",
      method: "POST",
      headers: {
        "X-Atlas-Tenant": "writer-a",
        "X-Atlas-Workspace": "novel-1"
      }
    });
    expect(JSON.stringify(requests)).toContain("/api/export");
    expect(JSON.stringify(requests)).toContain("/api/feedback");
  });

  it("ships an npm smoke command for local E2E QA", async () => {
    const pkg = JSON.parse(await readFile("package.json", "utf8")) as {
      scripts?: Record<string, string>;
    };

    expect(pkg.scripts?.["e2e:smoke"]).toBe("node scripts/e2e-localhost-smoke.mjs");
  });
});
