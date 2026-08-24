import pg from "pg";

const emailArg = process.argv.find((arg) => arg.startsWith("--email="));
const email = emailArg?.slice("--email=".length).trim().toLowerCase();
const apply = process.argv.includes("--apply");
const legacySubject = process.env.ATLAS2_LEGACY_OWNER_SUBJECT || "atlas-beta-operator";

if (!email || !email.includes("@")) {
  throw new Error("Usage: node scripts/transfer-atlas2-owner.mjs --email=operator@example.com [--apply]");
}
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const client = await pool.connect();
try {
  await client.query("BEGIN");
  const target = await client.query(
    `SELECT id, email FROM atlas_users
     WHERE email_verified = TRUE AND LOWER(email) = LOWER($1)
     ORDER BY last_login_at DESC LIMIT 1`,
    [email],
  );
  if (!target.rows[0]) throw new Error(`No verified Atlas user found for ${email}; complete Google login first`);

  const legacy = await client.query(
    `SELECT id FROM atlas_users WHERE provider_subject = $1 ORDER BY last_login_at DESC LIMIT 1`,
    [legacySubject],
  );
  if (!legacy.rows[0]) throw new Error(`Legacy owner ${legacySubject} was not found`);

  const projects = await client.query(
    `SELECT p.id, p.title
     FROM atlas_projects p
     JOIN atlas2_project_memberships m ON m.project_id = p.id
     WHERE m.user_id = $1 AND m.role = 'owner'
     ORDER BY p.updated_at DESC
     FOR UPDATE OF p`,
    [legacy.rows[0].id],
  );

  for (const project of projects.rows) {
    await client.query(
      `INSERT INTO atlas2_project_memberships (project_id, user_id, role, created_by)
       VALUES ($1, $2, 'owner', $2)
       ON CONFLICT (project_id, user_id) DO UPDATE SET role = 'owner', updated_at = NOW()`,
      [project.id, target.rows[0].id],
    );
  }

  const report = {
    apply,
    email: target.rows[0].email,
    legacySubject,
    projects: projects.rows,
  };

  if (apply) {
    for (const project of projects.rows) {
      const owners = await client.query(
        `SELECT COUNT(*)::int AS count FROM atlas2_project_memberships
         WHERE project_id = $1 AND role = 'owner'`,
        [project.id],
      );
      if (owners.rows[0].count < 2) throw new Error(`Owner handoff verification failed for ${project.id}`);
      await client.query(
        `DELETE FROM atlas2_project_memberships WHERE project_id = $1 AND user_id = $2`,
        [project.id, legacy.rows[0].id],
      );
    }
    await client.query("COMMIT");
  } else {
    await client.query("ROLLBACK");
  }
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  await client.query("ROLLBACK").catch(() => undefined);
  throw error;
} finally {
  client.release();
  await pool.end();
}
