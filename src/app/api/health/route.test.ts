import { afterEach, describe, expect, it } from "vitest";
import { GET } from "./route";

const originalAccessToken = process.env.ATLAS_BETA_ACCESS_TOKEN;
const originalAccessMode = process.env.ATLAS_PROJECT_ACCESS_MODE;
const originalSessionSecrets = process.env.ATLAS_SESSION_SECRETS;

afterEach(() => {
  if (originalAccessToken === undefined) {
    delete process.env.ATLAS_BETA_ACCESS_TOKEN;
  } else {
    process.env.ATLAS_BETA_ACCESS_TOKEN = originalAccessToken;
  }
  if (originalAccessMode === undefined) {
    delete process.env.ATLAS_PROJECT_ACCESS_MODE;
  } else {
    process.env.ATLAS_PROJECT_ACCESS_MODE = originalAccessMode;
  }
  if (originalSessionSecrets === undefined) {
    delete process.env.ATLAS_SESSION_SECRETS;
  } else {
    process.env.ATLAS_SESSION_SECRETS = originalSessionSecrets;
  }
});

describe("health API route", () => {
  it("returns an explicit boolean ok field for smoke checks", async () => {
    const response = GET();
    const payload = await response.json();

    expect(payload.ok).toBe(true);
    expect(payload.status).toBe("ok");
  });

  it("reports agent harness, tenant isolation, audit, and model router modules", async () => {
    const response = GET();
    const payload = await response.json();

    expect(payload.modules).toEqual(
      expect.arrayContaining([
        "agent",
        "model-router",
        "tenant",
        "audit",
        "context",
        "story-bible",
        "project-start",
        "ingestion-worker",
        "export",
        "auth-oidc"
      ])
    );
  });

  it("reports beta auth mode without exposing the token", async () => {
    process.env.ATLAS_BETA_ACCESS_TOKEN = "secret";

    const response = GET();
    const payload = await response.json();

    expect(payload.authMode).toBe("beta-token");
    expect(JSON.stringify(payload)).not.toContain("secret");
  });

  it("reports session auth mode without exposing session secrets", async () => {
    process.env.ATLAS_PROJECT_ACCESS_MODE = "session";
    process.env.ATLAS_SESSION_SECRETS = "current:session-secret";

    const response = GET();
    const payload = await response.json();

    expect(payload.authMode).toBe("session");
    expect(JSON.stringify(payload)).not.toContain("session-secret");
  });
});
