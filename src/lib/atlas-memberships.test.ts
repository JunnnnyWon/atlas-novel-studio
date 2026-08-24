import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createFileMembershipStore,
  createPostgresMembershipStore,
  resolveMembershipStore
} from "./atlas-memberships";

const tempRoots: string[] = [];
const originalMembershipPath = process.env.ATLAS_MEMBERSHIP_PATH;

function restoreEnv(key: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}

afterEach(async () => {
  restoreEnv("ATLAS_MEMBERSHIP_PATH", originalMembershipPath);
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("Atlas membership store", () => {
  it("uses a local file store unless DATABASE_URL is configured", () => {
    expect(resolveMembershipStore({ env: {} }).kind).toBe("file");
    expect(resolveMembershipStore({ env: { DATABASE_URL: "postgres://atlas:test@localhost/atlas" } }).kind).toBe("postgres");
  });

  it("round-trips workspace memberships in the file store", async () => {
    const root = await mkdtemp(join(tmpdir(), "atlas-memberships-"));
    tempRoots.push(root);
    const store = createFileMembershipStore({
      path: join(root, "memberships.json")
    });

    await store.upsertMembership({
      userId: "provider-user-1",
      email: "writer@example.com",
      tenantId: "writer-a",
      workspaceId: "novel-1",
      role: "writer"
    });
    await store.upsertMembership({
      userId: "provider-owner",
      tenantId: "writer-a",
      workspaceId: "novel-1",
      role: "owner"
    });

    await expect(store.listWorkspaceMemberships({
      tenantId: "writer-a",
      workspaceId: "novel-1"
    })).resolves.toEqual([
      {
        userId: "provider-owner",
        tenantId: "writer-a",
        workspaceId: "novel-1",
        role: "owner"
      },
      {
        userId: "provider-user-1",
        email: "writer@example.com",
        tenantId: "writer-a",
        workspaceId: "novel-1",
        role: "writer"
      }
    ]);
    await expect(store.findMembershipsForIdentity({
      userId: "provider-user-1",
      email: "writer@example.com"
    })).resolves.toHaveLength(1);

    await store.deleteMembership({
      userId: "provider-user-1",
      tenantId: "writer-a",
      workspaceId: "novel-1"
    });

    await expect(store.findMembershipsForIdentity({
      userId: "provider-user-1",
      email: "writer@example.com"
    })).resolves.toEqual([]);
  });

  it("ships a PostgreSQL migration for project memberships", async () => {
    const sql = await readFile(join(process.cwd(), "db", "migrations", "0004_atlas_memberships.sql"), "utf8");

    expect(sql).toContain("CREATE TABLE IF NOT EXISTS atlas_project_memberships");
    expect(sql).toContain("PRIMARY KEY (tenant_id, workspace_id, user_id)");
    expect(sql).toContain("CREATE INDEX IF NOT EXISTS atlas_project_memberships_user_idx");
  });

  it("persists memberships through PostgreSQL queries", async () => {
    const rows: Array<Record<string, unknown>> = [];
    const queries: Array<{ text: string; values: unknown[] }> = [];
    const store = createPostgresMembershipStore({
      query: async (text, values = []) => {
        queries.push({ text, values });
        if (text.includes("INSERT INTO atlas_project_memberships")) {
          rows.push({
            tenant_id: values[0],
            workspace_id: values[1],
            user_id: values[2],
            email: values[3],
            role: values[4]
          });
          return { rows: [rows.at(-1) ?? {}] };
        }
        if (text.includes("DELETE FROM atlas_project_memberships")) {
          const index = rows.findIndex((row) => (
            row.tenant_id === values[0] &&
            row.workspace_id === values[1] &&
            row.user_id === values[2]
          ));
          if (index >= 0) rows.splice(index, 1);
          return { rows: [] };
        }
        if (text.includes("workspace_id = $2")) {
          return { rows: rows.filter((row) => row.tenant_id === values[0] && row.workspace_id === values[1]) };
        }
        return { rows: rows.filter((row) => row.user_id === values[0] || row.email === values[1]) };
      }
    });

    await store.upsertMembership({
      userId: "provider-user-1",
      email: "writer@example.com",
      tenantId: "writer-a",
      workspaceId: "novel-1",
      role: "writer"
    });

    await expect(store.listWorkspaceMemberships({
      tenantId: "writer-a",
      workspaceId: "novel-1"
    })).resolves.toEqual([
      {
        userId: "provider-user-1",
        email: "writer@example.com",
        tenantId: "writer-a",
        workspaceId: "novel-1",
        role: "writer"
      }
    ]);
    expect(queries[0]?.text).toContain("INSERT INTO atlas_project_memberships");
    expect(queries[0]?.values.slice(0, 5)).toEqual([
      "writer-a",
      "novel-1",
      "provider-user-1",
      "writer@example.com",
      "writer"
    ]);
  });
});
