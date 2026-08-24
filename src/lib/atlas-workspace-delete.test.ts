import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtemp } from "node:fs/promises";
import { afterEach, describe, expect, it } from "vitest";
import {
  createFileAtlasWorkspaceDeletion,
  createPostgresAtlasWorkspaceDeletion
} from "./atlas-workspace-delete";

const tempRoots: string[] = [];

async function tempRoot() {
  const root = await mkdtemp(join(tmpdir(), "atlas-workspace-delete-"));
  tempRoots.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("atlas workspace deletion", () => {
  it("removes local workspace, audit, usage, and source asset prefix by scope", async () => {
    const root = await tempRoot();
    const assetRoot = await tempRoot();
    const workspacePath = join(root, "tenants", "writer-a", "workspaces", "novel-1.json");
    const auditPath = join(root, "tenants", "writer-a", "audit", "novel-1.jsonl");
    const usagePath = join(root, "tenants", "writer-a", "usage", "novel-1.jsonl");
    const sourceAssetPath = join(
      assetRoot,
      "tenants",
      "writer-a",
      "workspaces",
      "novel-1",
      "sources",
      "src-1.txt"
    );
    await mkdir(join(workspacePath, ".."), { recursive: true });
    await mkdir(join(auditPath, ".."), { recursive: true });
    await mkdir(join(usagePath, ".."), { recursive: true });
    await mkdir(join(sourceAssetPath, ".."), { recursive: true });
    await writeFile(workspacePath, "{\"sources\":[],\"canonFacts\":[]}", "utf8");
    await writeFile(auditPath, "{}\n", "utf8");
    await writeFile(usagePath, "{}\n", "utf8");
    await writeFile(sourceAssetPath, "원문", "utf8");

    const deletion = createFileAtlasWorkspaceDeletion({ sourceAssetRoot: assetRoot });
    const result = await deletion.deleteWorkspace({
      scope: { tenantId: "writer-a", workspaceId: "novel-1" },
      workspacePath,
      auditPath,
      usagePath
    });

    expect(result).toMatchObject({
      workspaceDeleted: true,
      auditDeleted: true,
      usageDeleted: true,
      sourceAssetsDeleted: true
    });
    await expect(readFile(workspacePath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(auditPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(usagePath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(sourceAssetPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("deletes all PostgreSQL rows that belong to the tenant/workspace", async () => {
    const queries: Array<{ text: string; values: unknown[] }> = [];
    const deletion = createPostgresAtlasWorkspaceDeletion({
      query: async (text, values = []) => {
        queries.push({ text, values });
        return { rows: [], rowCount: 1 };
      }
    });

    const result = await deletion.deleteWorkspace({
      scope: { tenantId: "writer-a", workspaceId: "novel-1" },
      workspacePath: "ignored.json",
      auditPath: "ignored.jsonl",
      usagePath: "ignored-usage.jsonl"
    });

    expect(queries.map((query) => query.text)).toEqual([
      expect.stringContaining("DELETE FROM atlas_source_vectors"),
      expect.stringContaining("DELETE FROM atlas_canon_edges"),
      expect.stringContaining("DELETE FROM atlas_source_index"),
      expect.stringContaining("DELETE FROM atlas_usage_events"),
      expect.stringContaining("DELETE FROM atlas_audit_events"),
      expect.stringContaining("DELETE FROM atlas_workspaces")
    ]);
    expect(queries.every((query) => JSON.stringify(query.values) === JSON.stringify(["writer-a", "novel-1"]))).toBe(true);
    expect(result).toMatchObject({
      workspaceDeleted: true,
      sourceIndexDeleted: true,
      canonEdgesDeleted: true,
      sourceVectorsDeleted: true,
      usageDeleted: true,
      auditDeleted: true
    });
  });
});
