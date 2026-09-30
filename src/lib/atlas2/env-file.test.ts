import { afterEach, describe, expect, it } from "vitest";
import { readRepoEnv, resetRepoEnvFileCache } from "./env-file";

const KEY = "ATLAS2_ENV_FILE_TEST_ONLY_KEY";

describe("readRepoEnv", () => {
  afterEach(() => {
    delete process.env[KEY];
    delete process.env.ATLAS2_E2E_STUB;
    resetRepoEnvFileCache();
  });

  it("prefers the process environment", () => {
    process.env[KEY] = "from-process";
    expect(readRepoEnv(KEY)).toBe("from-process");
  });

  it("ignores env files in e2e stub mode", () => {
    process.env.ATLAS2_E2E_STUB = "1";
    expect(readRepoEnv("GEMINI_API_KEY")).toBe(process.env.GEMINI_API_KEY?.trim() || null);
  });
});
