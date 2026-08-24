import { afterEach, describe, expect, it } from "vitest";
import { GET } from "./route";

const originalAccessToken = process.env.ATLAS_BETA_ACCESS_TOKEN;

afterEach(() => {
  if (originalAccessToken === undefined) {
    delete process.env.ATLAS_BETA_ACCESS_TOKEN;
  } else {
    process.env.ATLAS_BETA_ACCESS_TOKEN = originalAccessToken;
  }
});

describe("audit API beta access auth", () => {
  it("rejects audit reads with an invalid bearer token", async () => {
    process.env.ATLAS_BETA_ACCESS_TOKEN = "secret";

    const response = await GET(
      new Request("http://atlas.test/api/audit", {
        headers: { Authorization: "Bearer wrong" }
      })
    );

    expect(response.status).toBe(401);
    const payload = await response.json();
    expect(payload.reason).toBe("invalid beta access token");
    expect(JSON.stringify(payload)).not.toContain("secret");
  });
});
