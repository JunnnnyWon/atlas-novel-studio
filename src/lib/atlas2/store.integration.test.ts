import { beforeAll, describe, expect, it } from "vitest";
import type { Project } from "./types";

const databaseUrl = process.env.ATLAS2_TEST_DATABASE_URL;
if (process.env.ATLAS2_REQUIRE_PG_TESTS === "1" && !databaseUrl) {
  throw new Error("ATLAS2_TEST_DATABASE_URL is required. Postgres tests must not be skipped.");
}
const run = databaseUrl ? describe : describe.skip;

describe("Atlas2 store integration gate", () => {
  it("records that Postgres isolation tests need ATLAS2_TEST_DATABASE_URL", () => {
    if (!databaseUrl) {
      console.warn("store.integration.test.ts: ATLAS2_TEST_DATABASE_URL is unset; Postgres isolation checks are skipped.");
    }
    expect(databaseUrl ? /^postgres/i.test(databaseUrl) : true).toBe(true);
  });
});

run("Atlas2 PostgreSQL project isolation", () => {
  beforeAll(async () => {
    process.env.DATABASE_URL = databaseUrl;
    const { Pool } = await import("pg");
    const pool = new Pool({ connectionString: databaseUrl });
    await pool.query("TRUNCATE atlas2_audit_events, atlas2_manuscript_notes, atlas_project_invitations, atlas_manuscript_revisions, atlas_manuscript_chapters, atlas2_project_memberships, atlas_projects, atlas_users CASCADE");
    await pool.end();
  });

  it("lists only memberships and applies owner/writer/viewer roles", async () => {
    const store = await import("./store");
    const now = Date.now();
    const project: Project = {
      id: store.newId("proj"),
      title: "격리 검증 작품",
      topic: "테스트",
      genre: "테스트",
      logline: "격리를 검증한다.",
      premise: "",
      toneTags: [],
      characters: [],
      episodeSeeds: [],
      sources: [],
      candidates: [],
      reviews: [],
      answers: [],
      creationMode: "manuscript",
      manuscripts: [],
      manuscriptRevisions: [],
      createdAt: now,
      updatedAt: now,
      genesisProvider: "local",
      genesisFallback: true,
    };
    await store.saveProject(project, "google-owner");
    expect((await store.listProjects("google-owner")).map((item) => item.id)).toEqual([project.id]);
    expect(await store.listProjects("google-outsider")).toEqual([]);
    expect(await store.projectRoleForUser(project.id, "google-owner")).toBe("owner");
    expect(await store.projectRoleForUser(project.id, "google-outsider")).toBeNull();

    await store.ensureAtlas2User("google-writer", { provider: "google", email: "writer@example.com", emailVerified: true });
    await store.inviteProjectMember(project.id, "google-owner", "writer@example.com", "writer");
    expect(await store.acceptPendingAtlas2Invitations("google-writer", "writer@example.com")).toBe(1);
    expect(await store.projectRoleForUser(project.id, "google-writer")).toBe("writer");
    expect((await store.listProjects("google-writer")).map((item) => item.id)).toEqual([project.id]);

    const { Pool } = await import("pg");
    const pool = new Pool({ connectionString: databaseUrl });
    const owner = await pool.query<{ id: string }>(`SELECT id FROM atlas_users WHERE provider_subject = 'google-owner'`);
    const outsider = await pool.query<{ id: string }>(`SELECT id FROM atlas_users WHERE provider_subject = 'google-outsider'`);
    const ownerId = owner.rows[0].id;
    const outsiderId = outsider.rows[0].id;
    const rlsClient = await pool.connect();
    try {
      await rlsClient.query("BEGIN");
      await rlsClient.query("SET LOCAL ROLE atlas_app");
      await rlsClient.query(`SELECT set_config('app.user_id', $1, TRUE)`, [outsiderId]);
      expect((await rlsClient.query(`SELECT id FROM atlas_projects WHERE id = $1`, [project.id])).rowCount).toBe(0);
      await rlsClient.query(`SELECT set_config('app.user_id', $1, TRUE)`, [ownerId]);
      expect((await rlsClient.query(`SELECT id FROM atlas_projects WHERE id = $1`, [project.id])).rowCount).toBe(1);
      await rlsClient.query("ROLLBACK");
    } finally {
      rlsClient.release();
      await pool.end();
    }
  });
});
