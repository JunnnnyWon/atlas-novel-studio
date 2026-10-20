import { afterEach, describe, expect, it } from "vitest";
import { clampDays, exportGrowthDataset, readAdminGrowth, setAdminQueryForTests, toCsv, updateFeedbackStatus } from "./atlas-admin-growth";

afterEach(() => setAdminQueryForTests(undefined));

describe("growth CSV", () => {
  it("escapes, guards spreadsheet formulas and adds a BOM for Excel", () => {
    const csv = toCsv(["a", "b", "c"], [{ a: "=SUM(A1)", b: "쉼표, \"따옴표\"", c: { x: 1 } }, { a: null, b: 3, c: "+1" }]);
    expect(csv.startsWith("\uFEFFa,b,c\r\n")).toBe(true);
    expect(csv).toContain("'=SUM(A1),\"쉼표, \"\"따옴표\"\"\",\"{\"\"x\"\":1}\"");
    expect(csv).toContain(",3,'+1");
  });

  it("clamps the window", () => {
    expect(clampDays("abc")).toBe(30);
    expect(clampDays(9999)).toBe(365);
    expect(clampDays(7)).toBe(7);
  });
});

describe("growth report", () => {
  it("excludes internal accounts in every query and shapes the funnel and cohorts", async () => {
    const queries: Array<{ text: string; values?: unknown[] }> = [];
    setAdminQueryForTests(async (text, values) => {
      queries.push({ text, values });
      if (text.includes("provider_subject LIKE 'atlas-qa-%'")) return { rows: [{ provider_subject: "atlas-qa-1" }] };
      if (text.includes("AS signed_up")) return { rows: [{ signed_up: "4", consented: "4", onboarded: "2", created_project: "3", has_manuscript: "2", used_ai: "1", returned: "1", active_3_days: "0", exported: "0" }] };
      if (text.includes("week_offset")) return { rows: [{ week: "2026-10-05", week_offset: -1, users: "4" }, { week: "2026-10-05", week_offset: 0, users: "4" }, { week: "2026-10-05", week_offset: 1, users: "1" }] };
      if (text.includes("AS total_users")) return { rows: [{ total_users: "4", dau: "1", mau: "4" }] };
      return { rows: [] };
    });
    const report = await readAdminGrowth({ days: 30 });
    const scoped = queries.slice(1);
    expect(scoped.every((query) => Array.isArray(query.values?.[0]) && (query.values?.[0] as string[]).includes("atlas-qa-1"))).toBe(true);
    expect(report.summary).toMatchObject({ totalUsers: 4, dau: 1, mau: 4, stickinessPct: 25 });
    expect(report.funnel.map((step) => [step.id, step.pct])).toEqual([
      ["signed_up", 100], ["consented", 100], ["onboarded", 50], ["created_project", 75], ["has_manuscript", 50],
      ["used_ai", 25], ["returned", 25], ["active_3_days", 0], ["exported", 0],
    ]);
    expect(report.cohorts[0]).toMatchObject({ week: "2026-10-05", size: 4 });
    expect(report.cohorts[0].retainedPct.slice(0, 2)).toEqual([100, 25]);
  });

  it("masks emails in the user export unless the writer agreed to contact", async () => {
    setAdminQueryForTests(async (text) => {
      if (text.includes("AS external_id")) {
        return { rows: [
          { user_id: "1", email: "keep@x.com", consent_research_contact: true, consent_marketing: false },
          { user_id: "2", email: "hide@x.com", consent_research_contact: false, consent_marketing: null },
        ] };
      }
      return { rows: [] };
    });
    const { rows } = await exportGrowthDataset("users");
    expect(rows.map((row) => row.email)).toEqual(["keep@x.com", "h***@x.com"]);
  });

  it("only accepts known feedback states", async () => {
    await expect(updateFeedbackStatus("1; DROP", "done")).rejects.toThrow();
    await expect(updateFeedbackStatus("1", "deleted")).rejects.toThrow();
  });
});
