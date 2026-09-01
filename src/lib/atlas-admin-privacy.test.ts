import { describe, expect, it } from "vitest";
import { maskEmail } from "./atlas-admin-privacy";

describe("admin privacy helpers", () => {
  it("masks emails by default", () => {
    expect(maskEmail("owner@example.com")).toBe("o***@example.com");
    expect(maskEmail("owner@example.com", true)).toBe("owner@example.com");
    expect(maskEmail(null)).toBeNull();
  });
});
