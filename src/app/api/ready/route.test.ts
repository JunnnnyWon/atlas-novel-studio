import { afterEach, describe, expect, it } from "vitest";
import { GET } from "./route";

const originalEnv = {
  NODE_ENV: process.env.NODE_ENV,
  ATLAS_PROJECT_ACCESS_MODE: process.env.ATLAS_PROJECT_ACCESS_MODE,
  ATLAS_SESSION_SECRETS: process.env.ATLAS_SESSION_SECRETS,
  ATLAS_OIDC_AUTHORIZATION_ENDPOINT: process.env.ATLAS_OIDC_AUTHORIZATION_ENDPOINT,
  ATLAS_OIDC_TOKEN_ENDPOINT: process.env.ATLAS_OIDC_TOKEN_ENDPOINT,
  ATLAS_OIDC_USERINFO_ENDPOINT: process.env.ATLAS_OIDC_USERINFO_ENDPOINT,
  ATLAS_OIDC_CLIENT_ID: process.env.ATLAS_OIDC_CLIENT_ID,
  ATLAS_OIDC_CLIENT_SECRET: process.env.ATLAS_OIDC_CLIENT_SECRET,
  ATLAS_OIDC_REDIRECT_URI: process.env.ATLAS_OIDC_REDIRECT_URI,
  ATLAS_OIDC_DEFAULT_TENANT: process.env.ATLAS_OIDC_DEFAULT_TENANT,
  ATLAS_OIDC_DEFAULT_WORKSPACE: process.env.ATLAS_OIDC_DEFAULT_WORKSPACE,
  DATABASE_URL: process.env.DATABASE_URL,
  ATLAS_RETRIEVAL_MODE: process.env.ATLAS_RETRIEVAL_MODE,
  ATLAS_VECTOR_RETRIEVAL_MODE: process.env.ATLAS_VECTOR_RETRIEVAL_MODE,
  ATLAS_OBJECT_STORAGE_BUCKET: process.env.ATLAS_OBJECT_STORAGE_BUCKET,
  ATLAS_OBJECT_STORAGE_ENDPOINT: process.env.ATLAS_OBJECT_STORAGE_ENDPOINT,
  ZAI_API_KEY: process.env.ZAI_API_KEY,
  DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY
};

function restoreEnv(key: keyof typeof originalEnv) {
  const value = originalEnv[key];
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}

afterEach(() => {
  (Object.keys(originalEnv) as Array<keyof typeof originalEnv>).forEach(restoreEnv);
});

function clearDeploymentEnv() {
  (Object.keys(originalEnv) as Array<keyof typeof originalEnv>).forEach((key) => {
    delete process.env[key];
  });
}

describe("readiness API route", () => {
  it("returns 503 when production readiness checks fail", async () => {
    clearDeploymentEnv();
    process.env.NODE_ENV = "production";

    const response = GET();
    const payload = await response.json();

    expect(response.status).toBe(503);
    expect(payload).toMatchObject({
      status: "not-ready",
      target: "production"
    });
  });

  it("reports deployment readiness without exposing secret values", async () => {
    clearDeploymentEnv();
    process.env.NODE_ENV = "production";
    process.env.ATLAS_PROJECT_ACCESS_MODE = "session";
    process.env.ATLAS_SESSION_SECRETS = "current:session-secret-value";
    process.env.ATLAS_OIDC_AUTHORIZATION_ENDPOINT = "https://login.example.com/authorize";
    process.env.ATLAS_OIDC_TOKEN_ENDPOINT = "https://login.example.com/token";
    process.env.ATLAS_OIDC_USERINFO_ENDPOINT = "https://login.example.com/userinfo";
    process.env.ATLAS_OIDC_CLIENT_ID = "atlas-client";
    process.env.ATLAS_OIDC_CLIENT_SECRET = "oidc-secret-value";
    process.env.ATLAS_OIDC_REDIRECT_URI = "https://atlas.example.com/api/auth/oidc/callback";
    process.env.ATLAS_OIDC_DEFAULT_TENANT = "writer-a";
    process.env.ATLAS_OIDC_DEFAULT_WORKSPACE = "before-death";
    process.env.DATABASE_URL = "postgres://user:database-secret@db.example.com/atlas";
    process.env.ATLAS_RETRIEVAL_MODE = "postgres";
    process.env.ATLAS_VECTOR_RETRIEVAL_MODE = "pgvector";
    process.env.ATLAS_OBJECT_STORAGE_BUCKET = "atlas-sources";
    process.env.ATLAS_OBJECT_STORAGE_ENDPOINT = "https://account.r2.cloudflarestorage.com";
    process.env.ZAI_API_KEY = "zai-secret-value";
    process.env.DEEPSEEK_API_KEY = "deepseek-secret-value";

    const response = GET();
    const payload = await response.json();
    const serialized = JSON.stringify(payload);

    expect(response.status).toBe(200);
    expect(payload).toMatchObject({
      status: "ready",
      target: "production"
    });
    expect(serialized).not.toContain("session-secret-value");
    expect(serialized).not.toContain("oidc-secret-value");
    expect(serialized).not.toContain("database-secret");
    expect(serialized).not.toContain("zai-secret-value");
    expect(serialized).not.toContain("deepseek-secret-value");
  });
});
