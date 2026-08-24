import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { EvidenceSource } from "./atlas-data";
import { sanitizeStorageId } from "./atlas-tenant";

export type SourceAssetStorageKind = "file" | "s3";

export type SourceAssetScope = {
  tenantId: string;
  workspaceId: string;
};

export type SourceAssetRecord = {
  key: string;
  uri: string;
  bytes: number;
  sha256: string;
  contentType: string;
  storageKind: SourceAssetStorageKind;
};

export type PutSourceAssetInput = {
  source: EvidenceSource;
  scope: SourceAssetScope;
  contentType?: string;
};

export type SourceAssetStorage = {
  kind: SourceAssetStorageKind;
  putSourceAsset(input: PutSourceAssetInput): Promise<SourceAssetRecord>;
};

export type SourceAssetEnv = Record<string, string | undefined>;

export type FileSourceAssetStorageOptions = {
  root?: string;
};

export type S3PutObjectInput = {
  bucket: string;
  key: string;
  body: string;
  contentType: string;
  metadata: Record<string, string>;
};

export type S3SourceAssetStorageOptions = {
  bucket: string;
  endpoint?: string;
  region?: string;
  forcePathStyle?: boolean;
  putObject?: (input: S3PutObjectInput) => Promise<void>;
};

function currentEnv(): SourceAssetEnv {
  return typeof process === "undefined" ? {} : process.env;
}

function sha256(value: string) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function extensionWithDot(extension?: string) {
  const normalized = sanitizeStorageId(extension?.replace(/^\./, ""), "txt");
  return `.${normalized}`;
}

export function sourceAssetKey(input: SourceAssetScope & { sourceId: string; extension?: string }) {
  return [
    "tenants",
    sanitizeStorageId(input.tenantId, "demo"),
    "workspaces",
    sanitizeStorageId(input.workspaceId, "default"),
    "sources",
    `${sanitizeStorageId(input.sourceId, "source")}${extensionWithDot(input.extension)}`
  ].join("/");
}

function assetRecord(input: {
  key: string;
  uri: string;
  text: string;
  contentType: string;
  storageKind: SourceAssetStorageKind;
}): SourceAssetRecord {
  return {
    key: input.key,
    uri: input.uri,
    bytes: Buffer.byteLength(input.text, "utf8"),
    sha256: sha256(input.text),
    contentType: input.contentType,
    storageKind: input.storageKind
  };
}

export function createFileSourceAssetStorage(
  options: FileSourceAssetStorageOptions = {}
): SourceAssetStorage {
  const root = resolve(options.root ?? join(process.cwd(), "data", "source-assets"));

  return {
    kind: "file",
    async putSourceAsset(input) {
      const contentType = input.contentType ?? "text/plain; charset=utf-8";
      const key = sourceAssetKey({
        ...input.scope,
        sourceId: input.source.id,
        extension: "txt"
      });
      const filePath = join(root, key);

      await mkdir(join(filePath, ".."), { recursive: true });
      await writeFile(filePath, input.source.text, "utf8");

      return assetRecord({
        key,
        uri: `file://${filePath}`,
        text: input.source.text,
        contentType,
        storageKind: "file"
      });
    }
  };
}

async function defaultS3PutObject(options: S3SourceAssetStorageOptions, input: S3PutObjectInput) {
  const { PutObjectCommand, S3Client } = await import("@aws-sdk/client-s3");
  const client = new S3Client({
    region: options.region ?? "auto",
    endpoint: options.endpoint,
    forcePathStyle: options.forcePathStyle
  });

  await client.send(new PutObjectCommand({
    Bucket: input.bucket,
    Key: input.key,
    Body: input.body,
    ContentType: input.contentType,
    Metadata: input.metadata
  }));
}

export function createS3SourceAssetStorage(options: S3SourceAssetStorageOptions): SourceAssetStorage {
  return {
    kind: "s3",
    async putSourceAsset(input) {
      const contentType = input.contentType ?? "text/plain; charset=utf-8";
      const key = sourceAssetKey({
        ...input.scope,
        sourceId: input.source.id,
        extension: "txt"
      });
      const selectedScope = {
        tenantId: sanitizeStorageId(input.scope.tenantId, "demo"),
        workspaceId: sanitizeStorageId(input.scope.workspaceId, "default")
      };
      const putObject = options.putObject ?? ((putInput: S3PutObjectInput) => defaultS3PutObject(options, putInput));

      await putObject({
        bucket: options.bucket,
        key,
        body: input.source.text,
        contentType,
        metadata: {
          tenantId: selectedScope.tenantId,
          workspaceId: selectedScope.workspaceId,
          sourceId: input.source.id
        }
      });

      return assetRecord({
        key,
        uri: `s3://${options.bucket}/${key}`,
        text: input.source.text,
        contentType,
        storageKind: "s3"
      });
    }
  };
}

export function resolveSourceAssetStorage(input?: { env?: SourceAssetEnv }): SourceAssetStorage {
  const env = input?.env ?? currentEnv();
  const bucket = env.ATLAS_OBJECT_STORAGE_BUCKET?.trim();

  if (bucket) {
    return createS3SourceAssetStorage({
      bucket,
      endpoint: env.ATLAS_OBJECT_STORAGE_ENDPOINT,
      region: env.ATLAS_OBJECT_STORAGE_REGION,
      forcePathStyle: env.ATLAS_OBJECT_STORAGE_FORCE_PATH_STYLE === "true"
    });
  }

  return createFileSourceAssetStorage({
    root: env.ATLAS_OBJECT_STORAGE_ROOT
  });
}
