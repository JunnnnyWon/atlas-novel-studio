import { describe, expect, it } from "vitest";
import { evaluateAtlasReadiness } from "./atlas-readiness";

const productionEnv = {
  NODE_ENV: "production",
  ATLAS_PROJECT_ACCESS_MODE: "session",
  ATLAS_SESSION_SECRETS: "current:session-secret",
  ATLAS_OIDC_AUTHORIZATION_ENDPOINT: "https://login.example.com/authorize",
  ATLAS_OIDC_TOKEN_ENDPOINT: "https://login.example.com/token",
  ATLAS_OIDC_USERINFO_ENDPOINT: "https://login.example.com/userinfo",
  ATLAS_OIDC_CLIENT_ID: "atlas-client",
  ATLAS_OIDC_CLIENT_SECRET: "oidc-secret",
  ATLAS_OIDC_REDIRECT_URI: "https://atlas.example.com/api/auth/oidc/callback",
  ATLAS_OIDC_DEFAULT_TENANT: "writer-a",
  ATLAS_OIDC_DEFAULT_WORKSPACE: "before-death",
  DATABASE_URL: "postgres://user:pass@db.example.com/atlas",
  ATLAS_RETRIEVAL_MODE: "postgres",
  ATLAS_VECTOR_RETRIEVAL_MODE: "pgvector",
  ATLAS_OBJECT_STORAGE_BUCKET: "atlas-sources",
  ATLAS_OBJECT_STORAGE_ENDPOINT: "https://account.r2.cloudflarestorage.com",
  ZAI_API_KEY: "zai-secret",
  DEEPSEEK_API_KEY: "deepseek-secret"
};

const demoEnv = {
  NODE_ENV: "production",
  ATLAS_DEPLOYMENT_MODE: "demo",
  ATLAS_BETA_ACCESS_TOKEN: "demo-access-token",
  DATABASE_URL: "postgresql://atlas:password@atlas-postgres:5432/atlas",
  ATLAS_RETRIEVAL_MODE: "postgres",
  ATLAS_VECTOR_RETRIEVAL_MODE: "pgvector",
  ATLAS_OBJECT_STORAGE_BUCKET: "atlas-sources",
  ATLAS_OBJECT_STORAGE_ENDPOINT: "http://atlas-minio:9000",
  DEEPSEEK_API_KEY: "deepseek-secret"
};

describe("Atlas deployment readiness", () => {
  it("marks a single-VM demo deployment as ready without production OIDC", () => {
    const report = evaluateAtlasReadiness(demoEnv);

    expect(report.status).toBe("ready");
    expect(report.target).toBe("demo");
    expect(report.checks.every((check) => check.status === "pass")).toBe(true);
  });

  it("marks a demo deployment as not ready without beta access protection", () => {
    const envWithoutToken: Record<string, string> = { ...demoEnv };
    delete envWithoutToken.ATLAS_BETA_ACCESS_TOKEN;

    const report = evaluateAtlasReadiness(envWithoutToken);

    expect(report.status).toBe("not-ready");
    expect(report.checks.find((check) => check.id === "project-access")).toMatchObject({
      status: "fail",
      missingEnv: ["ATLAS_BETA_ACCESS_TOKEN"]
    });
  });

  it("allows an internal HTTP MinIO endpoint for the demo target", () => {
    const report = evaluateAtlasReadiness({
      ...demoEnv,
      ATLAS_OBJECT_STORAGE_ENDPOINT: "http://atlas-minio:9000"
    });

    expect(report.checks.find((check) => check.id === "source-assets")).toMatchObject({
      status: "pass"
    });
  });

  it("marks a demo without model keys as degraded but usable", () => {
    const envWithoutModels: Record<string, string> = { ...demoEnv };
    delete envWithoutModels.DEEPSEEK_API_KEY;

    const report = evaluateAtlasReadiness(envWithoutModels);

    expect(report.status).toBe("degraded");
    expect(report.checks.find((check) => check.id === "model-provider")).toMatchObject({
      status: "warn"
    });
  });

  it("marks production as not ready when required managed services are missing", () => {
    const report = evaluateAtlasReadiness({ NODE_ENV: "production" });

    expect(report.status).toBe("not-ready");
    expect(report.target).toBe("production");
    expect(report.checks.filter((check) => check.status === "fail").map((check) => check.id)).toEqual([
      "project-access",
      "database",
      "retrieval",
      "session-secrets",
      "oidc",
      "model-provider",
      "source-assets"
    ]);
    expect(report.checks.find((check) => check.id === "database")?.missingEnv).toEqual(["DATABASE_URL"]);
  });

  it("marks a fully configured production deployment as ready", () => {
    const report = evaluateAtlasReadiness(productionEnv);

    expect(report.status).toBe("ready");
    expect(report.target).toBe("production");
    expect(report.checks.every((check) => check.status === "pass")).toBe(true);
  });

  it("marks production as ready when only Gemini is configured", () => {
    const geminiOnly: Record<string, string> = { ...productionEnv };
    delete geminiOnly.DEEPSEEK_API_KEY;
    geminiOnly.GEMINI_API_KEY = "gemini-secret";

    const report = evaluateAtlasReadiness(geminiOnly);

    expect(report.status).toBe("ready");
    expect(report.checks.find((check) => check.id === "model-provider")).toMatchObject({
      status: "pass"
    });
  });

  it("marks production as not ready when OIDC URLs are malformed or insecure", () => {
    const insecureOidcEnv = {
      ...productionEnv,
      ATLAS_OIDC_AUTHORIZATION_ENDPOINT: "http://login.example.com/authorize",
      ATLAS_OIDC_TOKEN_ENDPOINT: "not-a-url",
      ATLAS_OIDC_REDIRECT_URI: "http://atlas.example.com/api/auth/oidc/callback"
    };

    const report = evaluateAtlasReadiness(insecureOidcEnv);

    expect(report.status).toBe("not-ready");
    expect(report.checks.find((check) => check.id === "oidc")).toMatchObject({
      status: "fail",
      invalidEnv: [
        "ATLAS_OIDC_AUTHORIZATION_ENDPOINT",
        "ATLAS_OIDC_TOKEN_ENDPOINT",
        "ATLAS_OIDC_REDIRECT_URI"
      ]
    });
  });

  it("marks production as not ready when DATABASE_URL is not a PostgreSQL URL", () => {
    const invalidDatabaseEnv = {
      ...productionEnv,
      DATABASE_URL: "mysql://user:pass@db.example.com/atlas"
    };

    const report = evaluateAtlasReadiness(invalidDatabaseEnv);

    expect(report.status).toBe("not-ready");
    expect(report.checks.find((check) => check.id === "database")).toMatchObject({
      status: "fail",
      invalidEnv: ["DATABASE_URL"]
    });
  });

  it("marks production as not ready when object storage endpoint is malformed or insecure", () => {
    const invalidObjectStorageEnv = {
      ...productionEnv,
      ATLAS_OBJECT_STORAGE_ENDPOINT: "http://account.r2.cloudflarestorage.com"
    };

    const report = evaluateAtlasReadiness(invalidObjectStorageEnv);

    expect(report.status).toBe("not-ready");
    expect(report.checks.find((check) => check.id === "source-assets")).toMatchObject({
      status: "fail",
      invalidEnv: ["ATLAS_OBJECT_STORAGE_ENDPOINT"]
    });
  });

  it("allows the private Docker MinIO endpoint in production", () => {
    const report = evaluateAtlasReadiness({
      ...productionEnv,
      ATLAS_OBJECT_STORAGE_ENDPOINT: "http://atlas-minio:9000"
    });

    expect(report.status).toBe("ready");
    expect(report.checks.find((check) => check.id === "source-assets")).toMatchObject({
      status: "pass"
    });
  });

  it("marks production as not ready when object storage endpoint is missing", () => {
    const missingObjectEndpointEnv: Record<string, string> = { ...productionEnv };
    delete missingObjectEndpointEnv.ATLAS_OBJECT_STORAGE_ENDPOINT;

    const report = evaluateAtlasReadiness(missingObjectEndpointEnv);

    expect(report.status).toBe("not-ready");
    expect(report.checks.find((check) => check.id === "source-assets")).toMatchObject({
      status: "fail",
      missingEnv: ["ATLAS_OBJECT_STORAGE_ENDPOINT"]
    });
  });

  it("marks production as not ready when the source text byte limit is invalid", () => {
    const invalidSourceLimitEnv = {
      ...productionEnv,
      ATLAS_MAX_SOURCE_TEXT_BYTES: "0"
    };

    const report = evaluateAtlasReadiness(invalidSourceLimitEnv);

    expect(report.status).toBe("not-ready");
    expect(report.checks.find((check) => check.id === "source-assets")).toMatchObject({
      status: "fail",
      invalidEnv: ["ATLAS_MAX_SOURCE_TEXT_BYTES"]
    });
  });

  it("marks production as not ready when agent rate limit settings are invalid", () => {
    const invalidRateLimitEnv = {
      ...productionEnv,
      ATLAS_MAX_AGENT_INPUT_BYTES: "0",
      ATLAS_AGENT_RATE_LIMIT_MAX: "0",
      ATLAS_AGENT_RATE_LIMIT_WINDOW_MS: "not-a-number"
    };

    const report = evaluateAtlasReadiness(invalidRateLimitEnv);

    expect(report.status).toBe("not-ready");
    expect(report.checks.find((check) => check.id === "model-provider")).toMatchObject({
      status: "fail",
      invalidEnv: [
        "ATLAS_MAX_AGENT_INPUT_BYTES",
        "ATLAS_AGENT_RATE_LIMIT_MAX",
        "ATLAS_AGENT_RATE_LIMIT_WINDOW_MS"
      ]
    });
  });

  it("marks production as not ready when interactive input limits are invalid", () => {
    const invalidInputLimitEnv = {
      ...productionEnv,
      ATLAS_MAX_CONTEXT_QUERY_BYTES: "0",
      ATLAS_MAX_REVIEW_DRAFT_BYTES: "not-a-number"
    };

    const report = evaluateAtlasReadiness(invalidInputLimitEnv);

    expect(report.status).toBe("not-ready");
    expect(report.checks.find((check) => check.id === "model-provider")).toMatchObject({
      status: "fail",
      invalidEnv: ["ATLAS_MAX_CONTEXT_QUERY_BYTES", "ATLAS_MAX_REVIEW_DRAFT_BYTES"]
    });
  });

  it("marks production as degraded when vector retrieval is not configured", () => {
    const envWithoutVector: Record<string, string> = { ...productionEnv };
    delete envWithoutVector.ATLAS_VECTOR_RETRIEVAL_MODE;

    const report = evaluateAtlasReadiness(envWithoutVector);

    expect(report.status).toBe("degraded");
    expect(report.checks.find((check) => check.id === "vector-retrieval")).toMatchObject({
      status: "warn",
      missingEnv: ["ATLAS_VECTOR_RETRIEVAL_MODE"]
    });
  });
});
