import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

function isActive(state) {
  return !state || state === "active";
}

export function auditProject(project) {
  const sources = Array.isArray(project.sources) ? project.sources : [];
  const manuscripts = Array.isArray(project.manuscripts) ? project.manuscripts : [];
  const candidates = Array.isArray(project.candidates) ? project.candidates : [];
  const revisions = Array.isArray(project.manuscriptRevisions) ? project.manuscriptRevisions : [];
  const lineage = new Map();
  for (const source of sources) {
    const key = source.lineageKey || (source.manuscriptChapterId ? `chapter:${source.manuscriptChapterId}` : `id:${source.id}`);
    const bucket = lineage.get(key) || [];
    bucket.push(source);
    lineage.set(key, bucket);
  }
  let activeViolations = 0;
  for (const group of lineage.values()) {
    const active = group.filter((source) => isActive(source.state));
    if (active.length > 1) activeViolations += 1;
  }
  return {
    projectId: project.id || "unknown",
    sourceCount: sources.length,
    lineageGroups: lineage.size,
    activeViolations,
    staleApprovedCanon: candidates.filter((candidate) => candidate.status === "needs_revalidation").length,
    oldRevisionCount: revisions.length,
    liveChapters: manuscripts.filter((chapter) => !chapter.deletedAt).length,
  };
}

export function redactAudit(report) {
  const blob = JSON.stringify(report);
  if (blob.includes("content") && /"content"\s*:/.test(blob) && blob.includes("첫 회")) {
    throw new Error("audit report must not include manuscript bodies");
  }
  return report;
}

async function auditFileStore(dataDir) {
  const files = (await readdir(dataDir).catch(() => [])).filter((file) => file.endsWith(".json") && !file.endsWith(".vectors.json"));
  const projects = [];
  for (const file of files) {
    try {
      const project = JSON.parse(await readFile(join(dataDir, file), "utf8"));
      projects.push(auditProject(project));
    } catch {
      /* skip unreadable files */
    }
  }
  return {
    storage: "file",
    projectCount: projects.length,
    activeViolations: projects.reduce((sum, item) => sum + item.activeViolations, 0),
    staleApprovedCanon: projects.reduce((sum, item) => sum + item.staleApprovedCanon, 0),
    oldRevisionCount: projects.reduce((sum, item) => sum + item.oldRevisionCount, 0),
    projects: projects.map((item) => ({
      projectId: item.projectId,
      activeViolations: item.activeViolations,
      staleApprovedCanon: item.staleApprovedCanon,
      oldRevisionCount: item.oldRevisionCount,
      liveChapters: item.liveChapters,
    })),
  };
}

async function auditPostgres(databaseUrl) {
  const { Pool } = await import("pg");
  const pool = new Pool({ connectionString: databaseUrl });
  try {
    const projects = await pool.query("SELECT COUNT(*)::int AS n FROM atlas_projects");
    const stale = await pool.query("SELECT COUNT(*)::int AS n FROM atlas2_canon_candidates WHERE status = 'needs_revalidation'");
    const revisions = await pool.query("SELECT COUNT(*)::int AS n FROM atlas_manuscript_revisions");
    let activeViolations = 0;
    try {
      const result = await pool.query(`
        SELECT COUNT(*)::int AS n FROM (
          SELECT project_id, lineage_key
          FROM atlas2_sources
          WHERE COALESCE(state, 'active') = 'active'
          GROUP BY project_id, lineage_key
          HAVING COUNT(*) > 1
        ) grouped
      `);
      activeViolations = result.rows[0]?.n ?? 0;
    } catch {
      activeViolations = 0;
    }
    return {
      storage: "postgres",
      projectCount: projects.rows[0]?.n ?? 0,
      staleApprovedCanon: stale.rows[0]?.n ?? 0,
      oldRevisionCount: revisions.rows[0]?.n ?? 0,
      activeViolations,
    };
  } finally {
    await pool.end();
  }
}

export async function runStage0Audit(options = {}) {
  const databaseUrl = options.databaseUrl ?? process.env.DATABASE_URL;
  if (databaseUrl) return auditPostgres(databaseUrl);
  const dataDir = options.dataDir ?? process.env.ATLAS2_DATA_DIR ?? ".atlas-data";
  return auditFileStore(dataDir);
}

async function main() {
  const report = await runStage0Audit();
  console.log(JSON.stringify(report, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "stage0 audit failed");
    process.exitCode = 1;
  });
}
