import { describe, expect, it } from "vitest";
import { evaluateAudit } from "./audit-gate.mjs";

const advisory = (severity, ghsa) => ({ severity, url: `https://github.com/advisories/${ghsa}` });
const report = (entries) => ({
  vulnerabilities: Object.fromEntries(entries.map(([name, via]) => [name, { via }])),
});
const exception = { advisory: "GHSA-aaaa", package: "braces", reason: "test", expires: "2027-01-31" };
const now = new Date("2026-10-20T00:00:00Z");

describe("audit gate", () => {
  it("tolerates an unexpired dev-only exception", () => {
    const full = report([["braces", [advisory("high", "GHSA-aaaa")]], ["micromatch", ["braces"]]]);
    const result = evaluateAudit({ full, prod: report([]), exceptions: [exception], now });
    expect(result).toMatchObject({ ok: true, failures: [] });
    expect(result.tolerated[0]).toContain("braces GHSA-aaaa");
  });

  it("never exempts an advisory that reaches production dependencies", () => {
    const vuln = report([["braces", [advisory("high", "GHSA-aaaa")]]]);
    const result = evaluateAudit({ full: vuln, prod: vuln, exceptions: [exception], now });
    expect(result.ok).toBe(false);
    expect(result.failures[0]).toContain("production");
  });

  it("fails on expired exceptions and on un-listed dev advisories", () => {
    const full = report([["braces", [advisory("high", "GHSA-aaaa")]], ["vitest", [advisory("critical", "GHSA-bbbb")]]]);
    const result = evaluateAudit({ full, prod: report([]), exceptions: [exception], now: new Date("2027-02-01T00:00:00Z") });
    expect(result.ok).toBe(false);
    expect(result.failures).toEqual(expect.arrayContaining([
      expect.stringContaining("expired"),
      expect.stringContaining("vitest GHSA-bbbb (dev) has no audit exception"),
    ]));
  });

  it("ignores moderate advisories", () => {
    const full = report([["@tiptap/core", [advisory("moderate", "GHSA-cccc")]]]);
    expect(evaluateAudit({ full, prod: full, exceptions: [], now }).ok).toBe(true);
  });
});
