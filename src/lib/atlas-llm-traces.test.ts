import { afterEach, describe, expect, it } from "vitest";
import { clipLlmTrace, listMemoryLlmTraces, recordLlmTrace, resetLlmTracesForTests, scrubSecretText } from "./atlas-llm-traces";

const original = {
  key: process.env.DEEPSEEK_API_KEY,
  database: process.env.DATABASE_URL,
};

afterEach(() => {
  resetLlmTracesForTests();
  if (original.key === undefined) delete process.env.DEEPSEEK_API_KEY;
  else process.env.DEEPSEEK_API_KEY = original.key;
  if (original.database === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = original.database;
});

describe("llm traces", () => {
  it("scrubs api keys and truncates oversized payloads", () => {
    process.env.DEEPSEEK_API_KEY = "sk-secret-value-do-not-leak";
    expect(scrubSecretText("Authorization: Bearer sk-secret-value-do-not-leak")).toContain("***");
    expect(scrubSecretText("Authorization: Bearer sk-secret-value-do-not-leak")).not.toContain("sk-secret-value-do-not-leak");
    const clipped = clipLlmTrace({
      messages: [{ role: "user", content: "원고 ".repeat(120_000) }],
      completion: "응답 ".repeat(50_000),
    });
    expect(clipped.truncated).toBe(true);
    expect(clipped.messages[0].content.length).toBeLessThan(210_000);
    expect(clipped.completion!.length).toBeLessThan(90_000);
  });

  it("keeps manuscript text in memory traces when DATABASE_URL is unset", async () => {
    delete process.env.DATABASE_URL;
    await recordLlmTrace({
      projectId: "proj_1",
      actorUserId: "user-1",
      task: "overview",
      provider: "deepseek",
      model: "deepseek-v4-flash",
      outcome: "success",
      messages: [{ role: "user", content: "비가 내리는 항구에서 서윤은 지도를 펼쳤다." }],
      completion: '{"title":"항구"}',
    });
    const traces = listMemoryLlmTraces();
    expect(traces[0].messages[0].content).toContain("항구");
    expect(JSON.stringify(traces)).not.toContain("sk-");
  });
});
