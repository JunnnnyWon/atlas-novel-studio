import { describe, expect, it } from "vitest";
import {
  advertisedStudioRoute,
  AGENT_TASK_CHAIN,
  buildChatCompletionBody,
  expandRouteStep,
  firstAvailableChatCall,
  GEMINI_FLASH_MODEL,
  GEMINI_PRO_MODEL,
  SOLAR_PRO_MODEL,
  STUDIO_TASK_CHAIN,
} from "./models";

describe("studio chat routes", () => {
  it("pins first-choice models per writer action", () => {
    expect(advertisedStudioRoute("extract").primary.id).toBe(GEMINI_FLASH_MODEL);
    expect(advertisedStudioRoute("overview").primary.id).toBe(GEMINI_FLASH_MODEL);
    expect(advertisedStudioRoute("review").primary.id).toBe(GEMINI_PRO_MODEL);
    expect(advertisedStudioRoute("context").primary.id).toBe(SOLAR_PRO_MODEL);
    expect(advertisedStudioRoute("genesis").primary.id).toBe(SOLAR_PRO_MODEL);
    expect(advertisedStudioRoute("assist").primary.id).toBe("deepseek-v4-flash");
  });

  it("skips models whose keys are missing", () => {
    const chosen = firstAvailableChatCall(STUDIO_TASK_CHAIN.extract.map(expandRouteStep), {
      DEEPSEEK_API_KEY: "ds",
    });
    expect(chosen?.id).toBe("deepseek-v4-flash");
    expect(firstAvailableChatCall(STUDIO_TASK_CHAIN.genesis.map(expandRouteStep), {
      UPSTAGE_API_KEY: "up",
    })?.id).toBe(SOLAR_PRO_MODEL);
  });

  it("keeps agent genesis and review on the same first-choice models", () => {
    expect(AGENT_TASK_CHAIN.project_genesis[0]?.model).toBe(SOLAR_PRO_MODEL);
    expect(AGENT_TASK_CHAIN.continuity_audit[0]?.model).toBe(GEMINI_PRO_MODEL);
    expect(AGENT_TASK_CHAIN.extraction[0]?.model).toBe(GEMINI_FLASH_MODEL);
  });
});

describe("chat completion bodies", () => {
  it("sends Gemini reasoning_effort and omits DeepSeek thinking and temperature", () => {
    const spec = expandRouteStep(STUDIO_TASK_CHAIN.extract[0]);
    const body = buildChatCompletionBody(spec, [{ role: "user", content: "추출" }], {
      json: true,
      temperature: 0.2,
      maxTokens: 100,
    });
    expect(body).toMatchObject({
      model: GEMINI_FLASH_MODEL,
      reasoning_effort: "low",
      response_format: { type: "json_object" },
      max_tokens: 100,
    });
    expect(body.thinking).toBeUndefined();
    expect(body.temperature).toBeUndefined();
  });

  it("sends DeepSeek thinking and never Gemini-style reasoning when thinking is off", () => {
    const spec = expandRouteStep(STUDIO_TASK_CHAIN.assist[0]);
    const body = buildChatCompletionBody(spec, [{ role: "user", content: "문장" }], {
      json: true,
      thinking: "disabled",
    });
    expect(body).toMatchObject({
      model: "deepseek-v4-flash",
      thinking: { type: "disabled" },
    });
    expect(body.reasoning_effort).toBeUndefined();
  });

  it("does not send reasoning_effort to Solar Pro; that field empties content", () => {
    const spec = expandRouteStep(STUDIO_TASK_CHAIN.context[0]);
    const body = buildChatCompletionBody(spec, [{ role: "user", content: "질문" }], { json: true });
    expect(body.model).toBe(SOLAR_PRO_MODEL);
    expect(body.reasoning_effort).toBeUndefined();
    expect(body.thinking).toBeUndefined();
  });
});
