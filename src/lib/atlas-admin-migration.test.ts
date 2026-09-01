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
});
