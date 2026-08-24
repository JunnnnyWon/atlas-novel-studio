import { afterEach, describe, expect, it } from "vitest";
import { POST } from "./route";

const originalMaxSourceTextBytes = process.env.ATLAS_MAX_SOURCE_TEXT_BYTES;

function restoreEnv(key: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}

afterEach(() => {
  restoreEnv("ATLAS_MAX_SOURCE_TEXT_BYTES", originalMaxSourceTextBytes);
});

describe("import API validation", () => {
  it("rejects empty import text before extraction", async () => {
    const response = await POST(
      new Request("http://atlas.test/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: "빈 메모",
          text: "   "
        })
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "Import text is empty"
    });
  });

  it("rejects import text over the configured byte limit before extraction", async () => {
    process.env.ATLAS_MAX_SOURCE_TEXT_BYTES = "8";

    const response = await POST(
      new Request("http://atlas.test/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: "긴 메모",
          text: "가나다"
        })
      })
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "Import text exceeds max source size"
    });
  });
});
