import { describe, expect, it, vi } from "vitest";
import {
  buildChatMessages,
  invokeRoutedModel,
  selectModelRoute
} from "./atlas-model-router";

describe("atlas model router", () => {
  it("routes hard planning to Gemini 3.8 Flash with DeepSeek Flash as fallback", () => {
    const route = selectModelRoute("global_planning");

    expect(route.primary.provider).toBe("gemini");
    expect(route.primary.model).toBe("gemini-3.8-flash");
    expect(route.fallback.provider).toBe("deepseek");
    expect(route.fallback.model).toBe("deepseek-flash");
  });

  it("routes logic-heavy continuity audits to Gemini 3.8 Flash first", () => {
    const route = selectModelRoute("continuity_audit");

    expect(route.primary.provider).toBe("gemini");
    expect(route.primary.model).toBe("gemini-3.8-flash");
    expect(route.fallback.provider).toBe("deepseek");
    expect(route.fallback.model).toBe("deepseek-flash");
  });

  it("routes project genesis to Solar Pro 4 first", () => {
    const route = selectModelRoute("project_genesis");

    expect(route.primary.provider).toBe("upstage");
    expect(route.primary.model).toBe("solar-pro4");
    expect(route.fallback.provider).toBe("deepseek");
    expect(route.fallback.model).toBe("deepseek-flash");
  });

  it("builds grounded chat messages with context packet evidence", () => {
    const messages = buildChatMessages({
      agent: "continuity_review_agent",
      instruction: "회차 초안의 지식 상태 오류를 검토하라.",
      writerInput: "서준은 회귀 사실을 이미 알고 있었다.",
      contextPacket: {
        query: "회귀 사실",
        includedSources: [
          {
            sourceId: "src-knowledge",
            label: "지식 상태 규칙",
            reason: "회귀 exact/tag match",
            score: 12,
            text: "1-5화 기준 회귀 사실을 아는 인물은 윤도현뿐이다.",
            retrievalMethods: ["exact"]
          }
        ],
        retrievalTrace: [],
        canonFacts: ["강서준 does-not-know 1-5화 기준 윤도현의 회귀 사실 (confirmed)"],
        riskNotes: [],
        confidence: "medium"
      }
    });

    expect(messages[0]?.role).toBe("system");
    expect(messages[0]?.content).toContain("continuity_review_agent");
    expect(messages[1]?.content).toContain("지식 상태 규칙");
    expect(messages[1]?.content).toContain("Writer input");
  });

  it("uses local fallback when provider API keys are absent", async () => {
    const fetcher = vi.fn();
    const result = await invokeRoutedModel({
      task: "continuity_audit",
      messages: [{ role: "user", content: "검토" }],
      env: {},
      fetcher
    });

    expect(result.provider).toBe("local");
    expect(result.usedFallback).toBe(true);
    expect(result.content).toContain("local deterministic fallback");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("calls the configured provider endpoint when an API key is available", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      choices: [
        {
          message: {
            content: "provider response"
          }
        }
      ],
      usage: {
        prompt_tokens: 12,
        completion_tokens: 4
      }
    })));

    const result = await invokeRoutedModel({
      task: "global_planning",
      messages: [{ role: "user", content: "계획" }],
      env: {
        DEEPSEEK_API_KEY: "deepseek-key"
      },
      fetcher
    });

    expect(result.provider).toBe("deepseek");
    expect(result.model).toBe("deepseek-flash");
    expect(result.content).toBe("provider response");
    expect(result.usage).toEqual({ promptTokens: 12, completionTokens: 4 });
    expect(result.telemetry).toMatchObject({
      latencyMs: expect.any(Number),
      estimatedCostUsd: expect.any(Number),
      attempts: [
        expect.objectContaining({
          provider: "deepseek",
          model: "deepseek-flash",
          status: "success"
        })
      ]
    });
    expect(result.telemetry?.estimatedCostUsd).toBeGreaterThan(0);
    expect(fetcher).toHaveBeenCalledWith(
      "https://api.deepseek.com/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer deepseek-key"
        })
      })
    );
    const body = JSON.parse(fetcher.mock.calls[0]?.[1]?.body?.toString() ?? "{}") as { max_tokens?: number };
    expect(body.max_tokens).toBe(2400);
  });

  it("uses non-thinking JSON mode for low-cost project genesis", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      choices: [
        {
          message: {
            content: "{\"title\":\"테스트\"}"
          }
        }
      ]
    })));

    const result = await invokeRoutedModel({
      task: "project_genesis",
      messages: [{ role: "user", content: "주제" }],
      env: {
        DEEPSEEK_API_KEY: "deepseek-key"
      },
      fetcher
    });

    expect(result.provider).toBe("deepseek");
    const body = JSON.parse(fetcher.mock.calls[0]?.[1]?.body?.toString() ?? "{}") as {
      thinking?: { type?: string };
      response_format?: { type?: string };
      reasoning_effort?: string;
    };
    expect(body.thinking?.type).toBe("disabled");
    expect(body.response_format?.type).toBe("json_object");
    expect(body.reasoning_effort).toBeUndefined();
  });

  it("uses non-thinking mode for low-cost DeepSeek flash agent routes", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      choices: [
        {
          message: {
            content: "provider response"
          }
        }
      ],
      usage: {
        prompt_tokens: 8,
        completion_tokens: 5
      }
    })));

    const result = await invokeRoutedModel({
      task: "extraction",
      messages: [{ role: "user", content: "인물 루카는 기록관이다." }],
      env: {
        DEEPSEEK_API_KEY: "deepseek-key"
      },
      fetcher
    });

    expect(result.provider).toBe("deepseek");
    expect(result.model).toBe("deepseek-flash");
    const body = JSON.parse(fetcher.mock.calls[0]?.[1]?.body?.toString() ?? "{}") as {
      thinking?: { type?: string };
      reasoning_effort?: string;
    };
    expect(body.thinking?.type).toBe("disabled");
    expect(body.reasoning_effort).toBeUndefined();
  });

  it("falls back when the primary provider returns an empty response body", async () => {
    const fetcher = vi.fn(async (_input: string, init?: RequestInit) => {
      const body = JSON.parse(init?.body?.toString() ?? "{}") as { model?: string };
      if (body.model === "gemini-3.8-flash") {
        return new Response(JSON.stringify({ choices: [{ message: { content: "   " } }] }));
      }

      return new Response(JSON.stringify({
        choices: [
          {
            message: {
              content: "fallback provider response"
            }
          }
        ]
      }));
    });

    const result = await invokeRoutedModel({
      task: "extraction",
      messages: [{ role: "user", content: "추출" }],
      env: {
        GEMINI_API_KEY: "gemini-key",
        DEEPSEEK_API_KEY: "deepseek-key"
      },
      fetcher
    });

    expect(result.provider).toBe("deepseek");
    expect(result.usedFallback).toBe(true);
    expect(result.content).toBe("fallback provider response");
    expect(result.telemetry?.attempts).toEqual([
      expect.objectContaining({
        provider: "gemini",
        model: "gemini-3.8-flash",
        status: "failure"
      }),
      expect.objectContaining({
        provider: "deepseek",
        status: "success"
      })
    ]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("uses fallback when a provider request times out", async () => {
    const fetcher = vi.fn((_input: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      init?.signal?.addEventListener("abort", () => {
        reject(new Error("request aborted"));
      });
    }));

    const result = await invokeRoutedModel({
      task: "global_planning",
      messages: [{ role: "user", content: "계획" }],
      env: {
        DEEPSEEK_API_KEY: "deepseek-key"
      },
      fetcher,
      timeoutMs: 1
    });

    expect(result.provider).toBe("local");
    expect(result.usedFallback).toBe(true);
    expect(result.error).toContain("timed out");
  });

  it("never treats legacy GLM keys as an available model provider", async () => {
    const fetcher = vi.fn();
    const result = await invokeRoutedModel({
      task: "scene_generation",
      messages: [{ role: "user", content: "장면 탐색" }],
      env: { ZAI_API_KEY: "legacy-zai-key", GLM_API_KEY: "legacy-glm-key" },
      fetcher
    });

    expect(result.provider).toBe("local");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("calls Gemini 3.8 Flash with reasoning_effort and without DeepSeek thinking", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: "gemini response" } }],
      usage: { prompt_tokens: 10, completion_tokens: 4 }
    })));

    const result = await invokeRoutedModel({
      task: "continuity_audit",
      messages: [{ role: "user", content: "점검" }],
      env: { GEMINI_API_KEY: "gemini-key" },
      fetcher
    });

    expect(result.provider).toBe("gemini");
    expect(result.model).toBe("gemini-3.8-flash");
    expect(result.usedFallback).toBe(false);
    expect(fetcher).toHaveBeenCalledWith(
      "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer gemini-key" })
      })
    );
    const body = JSON.parse(fetcher.mock.calls[0]?.[1]?.body?.toString() ?? "{}") as {
      thinking?: unknown;
      temperature?: number;
      reasoning_effort?: string;
    };
    expect(body.reasoning_effort).toBe("medium");
    expect(body.thinking).toBeUndefined();
    expect(body.temperature).toBeUndefined();
  });
});
