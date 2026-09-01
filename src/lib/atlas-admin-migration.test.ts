import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("platform admin migration", () => {
  it("creates atlas_ops and typed ops events without free-text columns", async () => {
    const sql = await readFile(join(process.cwd(), "db", "migrations", "0019_atlas_platform_admin.sql"), "utf8");
    expect(sql).toContain("CREATE ROLE atlas_ops");
    expect(sql).toContain("BYPASSRLS");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS atlas_ops_events");
    expect(sql).toContain("auth.login");
    expect(sql).not.toContain("manuscript");
    expect(sql).not.toContain("prompt");
  });

  it("grants content reads and a dedicated llm trace table", async () => {
    const sql = await readFile(join(process.cwd(), "db", "migrations", "0020_atlas_admin_content.sql"), "utf8");
    expect(sql).toContain("atlas_manuscript_chapters");
    expect(sql).toContain("atlas_llm_traces");
    expect(sql).toContain("admin.project_view");
    expect(sql).toContain("GRANT SELECT ON atlas_llm_traces TO atlas_ops");
  });
});
