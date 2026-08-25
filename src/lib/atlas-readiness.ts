export type AtlasReadinessTarget = "development" | "demo" | "production";
export type AtlasReadinessStatus = "ready" | "degraded" | "not-ready";
export type AtlasReadinessCheckStatus = "pass" | "warn" | "fail";

export type AtlasReadinessCheck = {
  id:
    | "project-access"
    | "database"
    | "retrieval"
    | "vector-retrieval"
    | "session-secrets"
    | "oidc"
    | "model-provider"
    | "source-assets";
  status: AtlasReadinessCheckStatus;
  message: string;
  missingEnv?: string[];
  invalidEnv?: string[];
};

export type AtlasReadinessReport = {
  status: AtlasReadinessStatus;
  target: AtlasReadinessTarget;
  checks: AtlasReadinessCheck[];
};

type ReadinessEnv = Record<string, string | undefined>;

function currentEnv(): ReadinessEnv {
  return typeof process === "undefined" ? {} : process.env;
}

function value(env: ReadinessEnv, key: string) {
  return env[key]?.trim() || undefined;
}

function missing(env: ReadinessEnv, keys: string[]) {
  return keys.filter((key) => !value(env, key));
}

function targetFromEnv(env: ReadinessEnv): AtlasReadinessTarget {
  if (value(env, "ATLAS_DEPLOYMENT_MODE") === "demo") {
    return "demo";
  }

  return env.NODE_ENV === "production" || value(env, "ATLAS_DEPLOYMENT_MODE") === "production"
    ? "production"
    : "development";
}

function pass(id: AtlasReadinessCheck["id"], message: string): AtlasReadinessCheck {
  return { id, status: "pass", message };
}

function fail(
  id: AtlasReadinessCheck["id"],
  message: string,
  missingEnv?: string[],
  invalidEnv?: string[]
): AtlasReadinessCheck {
  return {
    id,
    status: "fail",
    message,
    ...(missingEnv && missingEnv.length > 0 ? { missingEnv } : {}),
    ...(invalidEnv && invalidEnv.length > 0 ? { invalidEnv } : {})
  };
}

function warn(id: AtlasReadinessCheck["id"], message: string, missingEnv?: string[]): AtlasReadinessCheck {
  return {
    id,
    status: "warn",
    message,
    ...(missingEnv && missingEnv.length > 0 ? { missingEnv } : {})
  };
}

function validSessionKeyring(env: ReadinessEnv) {
  return (value(env, "ATLAS_SESSION_SECRETS") ?? "")
    .split(",")
    .some((entry) => {
      const separator = entry.indexOf(":");
      return separator > 0 && Boolean(entry.slice(0, separator).trim()) && Boolean(entry.slice(separator + 1).trim());
    });
}

function hasHttpsUrl(env: ReadinessEnv, key: string) {
  const raw = value(env, key);
  if (!raw) return false;

  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function hasHttpUrl(env: ReadinessEnv, key: string) {
  const raw = value(env, key);
  if (!raw) return false;

  try {
    const parsed = new URL(raw);
    return ["http:", "https:"].includes(parsed.protocol) && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function hasProductionObjectStorageUrl(env: ReadinessEnv, key: string) {
  const raw = value(env, key);
  if (!raw) return false;

  try {
    const parsed = new URL(raw);
    return (
      (parsed.protocol === "https:" && Boolean(parsed.hostname)) ||
      (parsed.protocol === "http:" && parsed.hostname === "atlas-minio" && parsed.port === "9000")
    );
  } catch {
    return false;
  }
}

function hasPostgresUrl(env: ReadinessEnv, key: string) {
  const raw = value(env, key);
  if (!raw) return false;

  try {
    const parsed = new URL(raw);
    return ["postgres:", "postgresql:"].includes(parsed.protocol) && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function invalidHttpsUrls(env: ReadinessEnv, keys: string[]) {
  return keys.filter((key) => Boolean(value(env, key)) && !hasHttpsUrl(env, key));
}

function invalidPositiveIntegerEnv(env: ReadinessEnv, keys: string[]) {
  return keys.filter((key) => {
    const raw = value(env, key);
    if (!raw) return false;
    const parsed = Number(raw);
    return !Number.isInteger(parsed) || parsed <= 0;
  });
}

function projectAccessCheck(env: ReadinessEnv, target: AtlasReadinessTarget): AtlasReadinessCheck {
  const mode = value(env, "ATLAS_PROJECT_ACCESS_MODE");
  if (target === "demo") {
    return value(env, "ATLAS_BETA_ACCESS_TOKEN")
      ? pass("project-access", "demo access is protected by a beta token")
      : fail("project-access", "demo deployment requires a beta access token", ["ATLAS_BETA_ACCESS_TOKEN"]);
  }

  if (target !== "production") {
    return pass("project-access", mode ? `project access mode configured as ${mode}` : "development can run without project access");
  }

  return mode === "session"
    ? pass("project-access", "session project access is enforced")
    : fail("project-access", "production requires revocable session project access", ["ATLAS_PROJECT_ACCESS_MODE"]);
}

function databaseCheck(env: ReadinessEnv, target: AtlasReadinessTarget): AtlasReadinessCheck {
  const configured = Boolean(value(env, "DATABASE_URL"));

  if (target === "demo") {
    if (!configured) {
      return fail("database", "demo deployment requires PostgreSQL storage", ["DATABASE_URL"]);
    }

    return hasPostgresUrl(env, "DATABASE_URL")
      ? pass("database", "demo PostgreSQL storage configured")
      : fail("database", "demo requires a valid PostgreSQL DATABASE_URL", undefined, ["DATABASE_URL"]);
  }

  if (target !== "production") {
    return pass("database", configured ? "PostgreSQL storage configured" : "development can run with local JSON storage");
  }

  if (!configured) {
    return fail("database", "production requires managed PostgreSQL storage", ["DATABASE_URL"]);
  }

  return hasPostgresUrl(env, "DATABASE_URL")
    ? pass("database", "managed PostgreSQL storage configured")
    : fail("database", "production requires a valid PostgreSQL DATABASE_URL", undefined, ["DATABASE_URL"]);
}

function retrievalCheck(env: ReadinessEnv, target: AtlasReadinessTarget): AtlasReadinessCheck {
  if (target === "demo") {
    return value(env, "ATLAS_RETRIEVAL_MODE") === "postgres"
      ? pass("retrieval", "demo PostgreSQL retrieval mode configured")
      : fail("retrieval", "demo requires PostgreSQL retrieval indexes", ["ATLAS_RETRIEVAL_MODE"]);
  }

  if (target !== "production") {
    return pass("retrieval", "development can use local hybrid retrieval");
  }

  return value(env, "ATLAS_RETRIEVAL_MODE") === "postgres"
    ? pass("retrieval", "PostgreSQL retrieval mode configured")
    : fail("retrieval", "production requires PostgreSQL retrieval indexes", ["ATLAS_RETRIEVAL_MODE"]);
}

function vectorRetrievalCheck(env: ReadinessEnv, target: AtlasReadinessTarget): AtlasReadinessCheck {
  const mode = value(env, "ATLAS_VECTOR_RETRIEVAL_MODE");
  if (target === "demo") {
    return mode === "pgvector"
      ? pass("vector-retrieval", "demo pgvector semantic retrieval configured")
      : warn("vector-retrieval", "demo should enable pgvector semantic retrieval", [
          "ATLAS_VECTOR_RETRIEVAL_MODE"
        ]);
  }

  if (target !== "production") {
    return pass("vector-retrieval", mode === "pgvector" ? "pgvector semantic retrieval configured" : "development can use local vector-style retrieval");
  }

  return mode === "pgvector"
    ? pass("vector-retrieval", "pgvector semantic retrieval configured")
    : warn("vector-retrieval", "production should enable pgvector semantic retrieval for high-recall context memory", [
        "ATLAS_VECTOR_RETRIEVAL_MODE"
      ]);
}

function sessionSecretsCheck(env: ReadinessEnv, target: AtlasReadinessTarget): AtlasReadinessCheck {
  if (target === "demo") {
    return pass("session-secrets", "demo uses beta-token access and does not require session keys");
  }

  if (target !== "production") {
    return pass("session-secrets", validSessionKeyring(env) ? "session keyring configured" : "development can run without session keyring");
  }

  return validSessionKeyring(env)
    ? pass("session-secrets", "session keyring configured")
    : fail("session-secrets", "production requires at least one kid:secret session key", ["ATLAS_SESSION_SECRETS"]);
}

function oidcCheck(env: ReadinessEnv, target: AtlasReadinessTarget): AtlasReadinessCheck {
  const required = [
    "ATLAS_OIDC_AUTHORIZATION_ENDPOINT",
    "ATLAS_OIDC_TOKEN_ENDPOINT",
    "ATLAS_OIDC_USERINFO_ENDPOINT",
    "ATLAS_OIDC_CLIENT_ID",
    "ATLAS_OIDC_CLIENT_SECRET",
    "ATLAS_OIDC_REDIRECT_URI",
    "ATLAS_OIDC_DEFAULT_TENANT",
    "ATLAS_OIDC_DEFAULT_WORKSPACE"
  ];
  const missingEnv = missing(env, required);
  const invalidEnv = invalidHttpsUrls(env, [
    "ATLAS_OIDC_AUTHORIZATION_ENDPOINT",
    "ATLAS_OIDC_TOKEN_ENDPOINT",
    "ATLAS_OIDC_USERINFO_ENDPOINT",
    "ATLAS_OIDC_REDIRECT_URI"
  ]);

  if (target === "demo") {
    return pass("oidc", "demo uses beta-token access and does not require OIDC");
  }

  if (target !== "production") {
    return pass("oidc", missingEnv.length === 0 && invalidEnv.length === 0 ? "OIDC login configured" : "development can run without OIDC provider");
  }

  return missingEnv.length === 0 && invalidEnv.length === 0
    ? pass("oidc", "OIDC login provider configured")
    : fail("oidc", "production requires valid HTTPS OIDC provider configuration", missingEnv, invalidEnv);
}

function modelProviderCheck(env: ReadinessEnv, target: AtlasReadinessTarget): AtlasReadinessCheck {
  const hasChatKey = Boolean(
    value(env, "DEEPSEEK_API_KEY") || value(env, "GEMINI_API_KEY") || value(env, "UPSTAGE_API_KEY")
  );
  const invalidEnv = invalidPositiveIntegerEnv(env, [
    "ATLAS_MAX_AGENT_INPUT_BYTES",
    "ATLAS_MAX_CONTEXT_QUERY_BYTES",
    "ATLAS_MAX_REVIEW_DRAFT_BYTES",
    "ATLAS_AGENT_RATE_LIMIT_MAX",
    "ATLAS_AGENT_RATE_LIMIT_WINDOW_MS"
  ]);

  if (target === "demo") {
    if (invalidEnv.length > 0) {
      return fail("model-provider", "demo model provider configuration has invalid optional values", undefined, invalidEnv);
    }

    return hasChatKey
      ? pass("model-provider", "demo chat model provider configured")
      : warn("model-provider", "demo is using deterministic local model fallback");
  }

  if (target !== "production") {
    return invalidEnv.length > 0
      ? warn("model-provider", "model provider configuration has invalid optional values")
      : pass("model-provider", hasChatKey ? "chat model provider configured" : "development can use local model fallback");
  }

  const missingEnv = hasChatKey ? [] : ["GEMINI_API_KEY", "DEEPSEEK_API_KEY", "UPSTAGE_API_KEY"];
  return missingEnv.length === 0 && invalidEnv.length === 0
    ? pass("model-provider", "chat model provider configured")
    : fail("model-provider", "production requires at least one chat LLM key with valid rate limits", missingEnv, invalidEnv);
}

function sourceAssetsCheck(env: ReadinessEnv, target: AtlasReadinessTarget): AtlasReadinessCheck {
  const bucket = value(env, "ATLAS_OBJECT_STORAGE_BUCKET");
  const endpoint = value(env, "ATLAS_OBJECT_STORAGE_ENDPOINT");
  const invalidLimits = invalidPositiveIntegerEnv(env, ["ATLAS_MAX_SOURCE_TEXT_BYTES"]);

  if (target === "demo") {
    const missingEnv = [
      ...(bucket ? [] : ["ATLAS_OBJECT_STORAGE_BUCKET"]),
      ...(endpoint ? [] : ["ATLAS_OBJECT_STORAGE_ENDPOINT"])
    ];
    const invalidEnv = [
      ...invalidLimits,
      ...(endpoint && !hasHttpUrl(env, "ATLAS_OBJECT_STORAGE_ENDPOINT") ? ["ATLAS_OBJECT_STORAGE_ENDPOINT"] : [])
    ];

    if (missingEnv.length > 0) {
      return fail("source-assets", "demo requires S3-compatible source asset storage", missingEnv);
    }

    return invalidEnv.length > 0
      ? fail("source-assets", "demo requires valid source asset configuration", undefined, invalidEnv)
      : pass("source-assets", "demo S3-compatible source asset storage configured");
  }

  const invalidEnv = [
    ...invalidLimits,
    ...(endpoint && !hasProductionObjectStorageUrl(env, "ATLAS_OBJECT_STORAGE_ENDPOINT")
      ? ["ATLAS_OBJECT_STORAGE_ENDPOINT"]
      : [])
  ];

  if (target !== "production") {
    return invalidEnv.length > 0
      ? warn("source-assets", "source asset configuration has invalid optional values", undefined)
      : pass("source-assets", bucket ? "object source storage configured" : "development can use local source asset storage");
  }

  const missingEnv = [
    ...(bucket ? [] : ["ATLAS_OBJECT_STORAGE_BUCKET"]),
    ...(endpoint ? [] : ["ATLAS_OBJECT_STORAGE_ENDPOINT"])
  ];

  if (missingEnv.length > 0) {
    return fail("source-assets", "production requires object storage for source assets", missingEnv);
  }

  return invalidEnv.length > 0
    ? fail("source-assets", "production requires valid source asset configuration", undefined, invalidEnv)
    : pass("source-assets", "object source asset storage configured");
}

export function evaluateAtlasReadiness(env: ReadinessEnv = currentEnv()): AtlasReadinessReport {
  const target = targetFromEnv(env);
  const checks = [
    projectAccessCheck(env, target),
    databaseCheck(env, target),
    retrievalCheck(env, target),
    vectorRetrievalCheck(env, target),
    sessionSecretsCheck(env, target),
    oidcCheck(env, target),
    modelProviderCheck(env, target),
    sourceAssetsCheck(env, target)
  ];
  const status = checks.some((check) => check.status === "fail")
    ? "not-ready"
    : checks.some((check) => check.status === "warn")
      ? "degraded"
      : "ready";

  return {
    status,
    target,
    checks
  };
}
