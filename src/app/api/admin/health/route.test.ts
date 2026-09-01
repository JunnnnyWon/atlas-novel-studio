import { afterEach, describe, expect, it } from "vitest";
import { GET } from "./route";

const original = process.env.ATLAS_OPS_BREAKGLASS_TOKEN;

afterEach(() => {
  if (original === undefined) delete process.env.ATLAS_OPS_BREAKGLASS_TOKEN;
  else process.env.ATLAS_OPS_BREAKGLASS_TOKEN = original;
});

describe("admin health break-glass", () => {
  it("opens infrastructure status with a break-glass token and does not include secrets", async () => {
    process.env.ATLAS_OPS_BREAKGLASS_TOKEN = "glass-secret";
    const response = await GET(new Request("http://atlas.test/api/admin/health", {
      headers: { "x-atlas-ops-breakglass": "glass-secret" },
    }));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.breakglass).toBe(true);
    expect(body.ready).toBeTruthy();
    expect(JSON.stringify(body)).not.toContain("glass-secret");
    expect(JSON.stringify(body)).not.toContain("DEEPSEEK_API_KEY=");
  });
});
