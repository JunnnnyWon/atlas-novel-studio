import { afterEach, describe, expect, it } from "vitest";
import { POST } from "./route";

const originalAccessToken = process.env.ATLAS_BETA_ACCESS_TOKEN;

afterEach(() => {
  if (originalAccessToken === undefined) {
    delete process.env.ATLAS_BETA_ACCESS_TOKEN;
  } else {
    process.env.ATLAS_BETA_ACCESS_TOKEN = originalAccessToken;
  }
});

describe("import API beta access auth", () => {
  it("rejects manuscript import without the configured beta token", async () => {
    process.env.ATLAS_BETA_ACCESS_TOKEN = "secret";

    const response = await POST(
      new Request("http://atlas.test/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: "민감 원고",
          text: "원문은 인증 없이 처리되면 안 된다."
        })
      })
    );

    expect(response.status).toBe(401);
  });

  it("allows manuscript import with x-atlas-beta-key", async () => {
    process.env.ATLAS_BETA_ACCESS_TOKEN = "secret";

    const response = await POST(
      new Request("http://atlas.test/api/import", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Atlas-Beta-Key": "secret"
        },
        body: JSON.stringify({
          label: "작가 메모",
          text: "검은 반지는 재단 기록실 출입 권한이다."
        })
      })
    );

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.candidates[0].subject).toBe("검은 반지");
  });
});
