import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import pg from "pg";

const apply = process.argv.includes("--apply");
const dataArg = process.argv.find((arg) => arg.startsWith("--data-dir="));
const ownerArg = process.argv.find((arg) => arg.startsWith("--owner-subject="));
const dataDir = resolve(dataArg?.slice("--data-dir=".length) || process.env.ATLAS2_DATA_DIR || ".atlas-data");
const ownerSubject = ownerArg?.slice("--owner-subject=".length) || process.env.ATLAS2_LEGACY_OWNER_SUBJECT || "atlas-beta-operator";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const files = (await readdir(dataDir)).filter((file) => file.endsWith(".json") && !file.endsWith(".vectors.json")).sort();
const projects = [];
for (const file of files) {
  const raw = await readFile(resolve(dataDir, file), "utf8");
  const project = JSON.parse(raw);
  projects.push({
    file,
    raw,
    project,
    sha256: createHash("sha256").update(raw).digest("hex"),
    chapters: Array.isArray(project.manuscripts) ? project.manuscripts.length : 0,
    revisions: Array.isArray(project.manuscriptRevisions) ? project.manuscriptRevisions.length : 0,
  });
}

if (apply) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const owner = await client.query(
      `INSERT INTO atlas_users (oidc_provider, provider_subject, display_name)
       VALUES ('atlas', $1, 'Legacy Atlas operator')
       ON CONFLICT (oidc_provider, provider_subject) DO UPDATE SET last_login_at = NOW()
       RETURNING id`,
      [ownerSubject],
    );
    const ownerId = owner.rows[0].id;
    for (const item of projects) {
      const project = item.project;
      const chapters = Array.isArray(project.manuscripts) ? project.manuscripts : [];
      const revisions = Array.isArray(project.manuscriptRevisions) ? project.manuscriptRevisions : [];
      await client.query(
        `INSERT INTO atlas_projects
         (id, title, creation_mode, project_state, created_by, legacy_id, created_at, updated_at)
         VALUES ($1, $2, $3, $4::jsonb, $5, $1, to_timestamp($6 / 1000.0), to_timestamp($7 / 1000.0))
         ON CONFLICT (id) DO NOTHING`,
        [project.id, project.title || "제목 없는 작품", project.creationMode === "manuscript" ? "manuscript" : "idea", JSON.stringify(project), ownerId, project.createdAt, project.updatedAt],
      );
      await client.query(
        `INSERT INTO atlas2_project_memberships (project_id, user_id, role, created_by)
         VALUES ($1, $2, 'owner', $2) ON CONFLICT (project_id, user_id) DO NOTHING`,
        [project.id, ownerId],
      );
      for (const chapter of chapters) {
        await client.query(
          `INSERT INTO atlas_manuscript_chapters
           (id, project_id, title, chapter_order, content, version, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,to_timestamp($7/1000.0),to_timestamp($8/1000.0))
           ON CONFLICT (id) DO NOTHING`,
          [chapter.id, project.id, chapter.title, chapter.order, chapter.content, chapter.version, chapter.createdAt, chapter.updatedAt],
        );
      }
      for (const revision of revisions) {
        await client.query(
          `INSERT INTO atlas_manuscript_revisions
           (id, project_id, chapter_id, content, version, reason, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,to_timestamp($7/1000.0)) ON CONFLICT (id) DO NOTHING`,
          [revision.id, project.id, revision.chapterId, revision.content, revision.version, revision.reason, revision.createdAt],
        );
      }
      for (const chapter of chapters) {
        if (chapter.lastAnalyzedRevisionId) {
          await client.query(`UPDATE atlas_manuscript_chapters SET last_analyzed_revision_id=$1 WHERE id=$2`, [chapter.lastAnalyzedRevisionId, chapter.id]);
        }
      }
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

const dbCounts = await pool.query(
  `SELECT
     (SELECT COUNT(*)::int FROM atlas_projects) AS projects,
     (SELECT COUNT(*)::int FROM atlas_manuscript_chapters) AS chapters,
     (SELECT COUNT(*)::int FROM atlas_manuscript_revisions) AS revisions`,
);
console.log(JSON.stringify({
  mode: apply ? "applied" : "dry-run",
  dataDir,
  ownerSubject,
  source: {
    projects: projects.length,
    chapters: projects.reduce((sum, item) => sum + item.chapters, 0),
    revisions: projects.reduce((sum, item) => sum + item.revisions, 0),
    files: projects.map(({ file, sha256, chapters, revisions }) => ({ file, sha256, chapters, revisions })),
  },
  database: dbCounts.rows[0],
}, null, 2));
await pool.end();
