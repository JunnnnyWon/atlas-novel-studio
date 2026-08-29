import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyManagedMigrations,
  listMigrationFiles,
  redactDatabaseUrl
} from "./apply-managed-migrations.mjs";

const tempRoots = [];

async function tempMigrations(files) {
  const root = await mkdtemp(join(tmpdir(), "atlas-managed-migrations-"));
  tempRoots.push(root);
  await Promise.all(
    Object.entries(files).map(([name, sql]) => writeFile(join(root, name), sql, "utf8"))
  );
  return root;
}

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("managed migration runner", () => {
  it("lists SQL migrations in deterministic filename order", async () => {
    const migrationsDir = await tempMigrations({
      "0002_second.sql": "CREATE TABLE second();",
      "0001_first.sql": "CREATE TABLE first();",
      "ignored.txt": "not sql"
    });

    const files = await listMigrationFiles(migrationsDir);

    expect(files.map((file) => file.name)).toEqual(["0001_first.sql", "0002_second.sql"]);
  });

  it("applies every migration to a managed DATABASE_URL without leaking credentials", async () => {
    const migrationsDir = await tempMigrations({
      "0001_first.sql": "CREATE TABLE first();",
      "0002_second.sql": "CREATE TABLE second();"
    });
    const applied = [];

    const report = await applyManagedMigrations({
      databaseUrl: "postgresql://writer:secret-password@db.example.com/atlas",
      migrationsDir,
      query: async (sql) => {
        applied.push(sql.trim());
        return { rows: [] };
      }
    });

    expect(applied).toEqual(["CREATE TABLE first();", "CREATE TABLE second();"]);
    expect(report).toEqual({
      status: "applied",
      database: "postgresql://writer:***@db.example.com/atlas",
      migrationCount: 2,
      migrations: ["0001_first.sql", "0002_second.sql"]
    });
    expect(JSON.stringify(report)).not.toContain("secret-password");
  });

  it("supports dry-run planning without executing SQL", async () => {
    const migrationsDir = await tempMigrations({
      "0001_first.sql": "CREATE TABLE first();"
    });
    let queryCount = 0;

    const report = await applyManagedMigrations({
      databaseUrl: "postgresql://writer:secret-password@db.example.com/atlas",
      migrationsDir,
      dryRun: true,
      query: async () => {
        queryCount += 1;
        return { rows: [] };
      }
    });

    expect(queryCount).toBe(0);
    expect(report).toMatchObject({
      status: "planned",
      migrationCount: 1,
      migrations: ["0001_first.sql"]
    });
  });

  it("plans a single latest rollback without executing SQL", async () => {
    const migrationsDir = await tempMigrations({
      "0018_last.sql": "SELECT 1;"
    });
    const rollbacksDir = await tempMigrations({
      "0017_first.sql": "DROP TABLE first;",
      "0018_last.sql": "DROP TABLE last;"
    });
    let queryCount = 0;
    const report = await applyManagedMigrations({
      databaseUrl: "postgresql://writer:secret@db.example.com/atlas",
      migrationsDir,
      rollbacksDir,
      rollback: true,
      dryRun: true,
      query: async () => {
        queryCount += 1;
        return { rows: [] };
      }
    });
    expect(queryCount).toBe(0);
    expect(report.status).toBe("rollback-planned");
    expect(report.migrations).toEqual(["0018_last.sql"]);
  });

  it("requires a PostgreSQL DATABASE_URL", async () => {
    await expect(applyManagedMigrations({ databaseUrl: "", migrationsDir: "db/migrations" }))
      .rejects.toThrow("DATABASE_URL is required");
    await expect(applyManagedMigrations({ databaseUrl: "mysql://writer:secret@db/atlas", migrationsDir: "db/migrations" }))
      .rejects.toThrow("DATABASE_URL must use postgres:// or postgresql://");
  });

  it("redacts database URLs before reporting", () => {
    expect(redactDatabaseUrl("postgresql://writer:secret-password@db.example.com/atlas")).toBe(
      "postgresql://writer:***@db.example.com/atlas"
    );
  });
});
