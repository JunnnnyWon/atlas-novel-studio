import { pathToFileURL } from "node:url";
import { readdir, readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";

function defaultMigrationsDir() {
  return resolve(process.cwd(), "db", "migrations");
}

function validateDatabaseUrl(databaseUrl) {
  if (!databaseUrl?.trim()) {
    throw new Error("DATABASE_URL is required");
  }
  const parsed = new URL(databaseUrl);
  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new Error("DATABASE_URL must use postgres:// or postgresql://");
  }
  return parsed;
}

export function redactDatabaseUrl(databaseUrl) {
  const parsed = validateDatabaseUrl(databaseUrl);
  if (parsed.password) {
    parsed.password = "***";
  }
  return parsed.toString();
}

export async function listMigrationFiles(migrationsDir = defaultMigrationsDir()) {
  const entries = await readdir(migrationsDir, { withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => ({
      name: entry.name,
      path: resolve(migrationsDir, entry.name)
    }))
    .sort((left, right) => left.name.localeCompare(right.name));

  if (files.length === 0) {
    throw new Error(`No SQL migrations found in ${migrationsDir}`);
  }

  return files;
}

async function createPgQuery(databaseUrl) {
  const { Pool } = await import("pg");
  const pool = new Pool({ connectionString: databaseUrl });
  return {
    query: (sql) => pool.query(sql),
    close: () => pool.end()
  };
}

function defaultRollbacksDir() {
  return resolve(process.cwd(), "db", "rollbacks");
}

export async function listRollbackFiles(rollbacksDir = defaultRollbacksDir()) {
  const entries = await readdir(rollbacksDir, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => ({
      name: entry.name,
      path: resolve(rollbacksDir, entry.name)
    }))
    .sort((left, right) => right.name.localeCompare(left.name));
}

export async function applyManagedMigrations(options = {}) {
  const databaseUrl = options.databaseUrl ?? process.env.DATABASE_URL;
  validateDatabaseUrl(databaseUrl);
  const migrationsDir = options.migrationsDir ?? defaultMigrationsDir();
  const files = options.rollback
    ? (await listRollbackFiles(options.rollbacksDir ?? defaultRollbacksDir())).slice(0, 1)
    : await listMigrationFiles(migrationsDir);

  if (files.length === 0 && options.rollback) {
    throw new Error("No SQL rollbacks found");
  }

  if (options.dryRun) {
    return {
      status: options.rollback ? "rollback-planned" : "planned",
      database: redactDatabaseUrl(databaseUrl),
      migrationCount: files.length,
      migrations: files.map((file) => file.name)
    };
  }

  const client = options.query
    ? { query: options.query, close: async () => undefined }
    : await createPgQuery(databaseUrl);

  try {
    for (const file of files) {
      const sql = await readFile(file.path, "utf8");
      await client.query(sql);
    }
  } finally {
    await client.close();
  }

  return {
    status: options.rollback ? "rolled-back" : "applied",
    database: redactDatabaseUrl(databaseUrl),
    migrationCount: files.length,
    migrations: files.map((file) => file.name)
  };
}

function formatReport(report) {
  const lines = [
    `Atlas managed migrations: ${report.status}`,
    `database: ${report.database}`,
    `migrations: ${report.migrationCount}`
  ];
  report.migrations.forEach((name) => lines.push(`- ${name}`));
  return lines.join("\n");
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const report = await applyManagedMigrations({
    dryRun: args.has("--dry-run"),
    rollback: args.has("--rollback"),
    migrationsDir: process.env.ATLAS_MIGRATIONS_DIR || defaultMigrationsDir()
  });

  if (args.has("--json")) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatReport(report));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "managed migration failed");
    process.exitCode = 1;
  });
}
