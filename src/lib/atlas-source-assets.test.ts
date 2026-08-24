import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { importSourceText } from "./atlas-engine";
import {
  createFileSourceAssetStorage,
  createS3SourceAssetStorage,
  resolveSourceAssetStorage,
  sourceAssetKey
} from "./atlas-source-assets";

const tempRoots: string[] = [];

async function tempRoot() {
  const root = await mkdtemp(join(tmpdir(), "atlas-source-assets-"));
  tempRoots.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("atlas source asset storage", () => {
  it("uses file storage unless an object storage bucket is configured", () => {
    expect(resolveSourceAssetStorage({ env: {} }).kind).toBe("file");
    expect(resolveSourceAssetStorage({ env: { ATLAS_OBJECT_STORAGE_BUCKET: "atlas-sources" } }).kind).toBe("s3");
  });

  it("builds storage-safe source asset keys by tenant/workspace/source", () => {
    expect(sourceAssetKey({
      tenantId: "Writer A",
      workspaceId: "Novel 1",
      sourceId: "src-import-abc",
      extension: "txt"
    })).toBe("tenants/writer-a/workspaces/novel-1/sources/src-import-abc.txt");
  });

  it("writes source text to local file storage and returns content metadata", async () => {
    const root = await tempRoot();
    const storage = createFileSourceAssetStorage({ root });
    const analysis = importSourceText({
      label: "원본 메모",
      text: "강서준은 6화까지 회귀 사실을 모른다."
    });

    const asset = await storage.putSourceAsset({
      source: analysis.source,
      scope: { tenantId: "Writer A", workspaceId: "Novel 1" },
      contentType: "text/plain; charset=utf-8"
    });

    expect(asset).toMatchObject({
      key: `tenants/writer-a/workspaces/novel-1/sources/${analysis.source.id}.txt`,
      bytes: Buffer.byteLength(analysis.source.text, "utf8"),
      contentType: "text/plain; charset=utf-8",
      storageKind: "file"
    });
    expect(asset.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(await readFile(asset.uri.replace("file://", ""), "utf8")).toBe(analysis.source.text);
  });

  it("puts source text through the S3-compatible adapter without leaking raw text into the uri", async () => {
    const calls: Array<{
      bucket: string;
      key: string;
      body: string;
      contentType: string;
      metadata: Record<string, string>;
    }> = [];
    const storage = createS3SourceAssetStorage({
      bucket: "atlas-sources",
      putObject: async (input) => {
        calls.push(input);
      }
    });
    const analysis = importSourceText({
      label: "원본 메모",
      text: "비 오는 날의 캠퍼스 정문은 늘 닫혀 있다."
    });

    const asset = await storage.putSourceAsset({
      source: analysis.source,
      scope: { tenantId: "Writer A", workspaceId: "Novel 1" },
      contentType: "text/plain; charset=utf-8"
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      bucket: "atlas-sources",
      key: `tenants/writer-a/workspaces/novel-1/sources/${analysis.source.id}.txt`,
      body: analysis.source.text,
      contentType: "text/plain; charset=utf-8",
      metadata: {
        tenantId: "writer-a",
        workspaceId: "novel-1",
        sourceId: analysis.source.id
      }
    });
    expect(asset.uri).toBe(`s3://atlas-sources/tenants/writer-a/workspaces/novel-1/sources/${analysis.source.id}.txt`);
    expect(asset.uri).not.toContain(analysis.source.text);
    expect(asset.storageKind).toBe("s3");
  });
});
