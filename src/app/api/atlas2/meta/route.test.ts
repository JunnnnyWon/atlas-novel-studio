import { afterEach, describe, expect, it } from "vitest";
import { GET } from "./route";
import { POST as createProject } from "../projects/route";

const originalAccessToken = process.env.ATLAS_BETA_ACCESS_TOKEN;

afterEach(() => {
  if (originalAccessToken === undefined) {
    delete process.env.ATLAS_BETA_ACCESS_TOKEN;
  } else {
    process.env.ATLAS_BETA_ACCESS_TOKEN = originalAccessToken;
  }
});

describe("Atlas 2 beta access auth", () => {
  it("rejects Atlas 2 metadata without the configured beta token", async () => {
    process.env.ATLAS_BETA_ACCESS_TOKEN = "secret";

    const response = await GET(new Request("http://atlas.test/api/atlas2/meta"));

    expect(response.status).toBe(401);
  });

  it("allows Atlas 2 metadata with a bearer token", async () => {
    process.env.ATLAS_BETA_ACCESS_TOKEN = "secret";

    const response = await GET(
      new Request("http://atlas.test/api/atlas2/meta", {
        headers: { Authorization: "Bearer secret" }
      })
    );

    expect(response.status).toBe(200);
  });

  it("rejects project creation before parsing an unauthenticated request body", async () => {
    process.env.ATLAS_BETA_ACCESS_TOKEN = "secret";

    const response = await createProject(
      new Request("http://atlas.test/api/atlas2/projects", {
        method: "POST",
        body: "not-json"
      })
    );

    expect(response.status).toBe(401);
  });
});
