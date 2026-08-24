import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_FAQ_OPEN,
  LANDING_FAQS,
  METHOD_PARTS,
  PROJECT_MANAGER_PATH,
  WORK_CASES,
  faqAnswer,
  faqIsOpen,
  projectManagerCtaHref,
  toggleFaq,
} from "./landing-ui";

const here = dirname(fileURLToPath(import.meta.url));
const landingSource = readFileSync(join(here, "../../components/atlas2/LandingV2.tsx"), "utf8");

describe("landing FAQ toggle from default start state", () => {
  it("starts with the first item open and hides that answer after the same item is clicked", () => {
    expect(DEFAULT_FAQ_OPEN).toBe(0);
    expect(faqIsOpen(DEFAULT_FAQ_OPEN, 0)).toBe(true);
    expect(faqAnswer(DEFAULT_FAQ_OPEN, 0)).toBe(LANDING_FAQS[0].a);

    const afterClose = toggleFaq(DEFAULT_FAQ_OPEN, 0);
    expect(afterClose).toBe(-1);
    expect(faqIsOpen(afterClose, 0)).toBe(false);
    expect(faqAnswer(afterClose, 0)).toBeNull();
  });

  it("opens another item from the default open state", () => {
    const afterSwitch = toggleFaq(DEFAULT_FAQ_OPEN, 2);
    expect(afterSwitch).toBe(2);
    expect(faqAnswer(afterSwitch, 2)).toBe(LANDING_FAQS[2].a);
    expect(faqAnswer(afterSwitch, 0)).toBeNull();
  });

  it("lists PDF and HWPX beside TXT, Markdown, and Word", () => {
    const answer = LANDING_FAQS.find((item) => item.q.includes("파일"))?.a || "";
    expect(answer).toMatch(/PDF/);
    expect(answer).toMatch(/HWPX/);
  });

  it("points one-line idea FAQ to project manager", () => {
    const answer = LANDING_FAQS.find((item) => item.q.includes("아이디어"))?.a || "";
    expect(answer).toMatch(/프로젝트 관리/);
  });
});

describe("landing project manager CTA", () => {
  it("resolves to the projects route used by the shipped landing", () => {
    expect(projectManagerCtaHref()).toBe("/projects");
    expect(projectManagerCtaHref()).toBe(PROJECT_MANAGER_PATH);
    expect(landingSource).toContain("프로젝트 관리");
    expect(landingSource).toContain("PROJECT_MANAGER_PATH");
    expect(landingSource).not.toContain("새 프로젝트 시작하기");
    expect(landingSource).not.toContain("작업실로 이동");
    expect(landingSource).not.toContain("작업실 열기");
  });
});

describe("landing ATLAS labels", () => {
  it("exposes the work and method labels from the shipped data", () => {
    expect(WORK_CASES.map((item) => item.title)).toEqual(["원고", "설정집", "제출"]);
    expect(METHOD_PARTS.map((item) => item.key)).toEqual(["자료", "채택", "점검"]);
    expect(landingSource).toContain("ThemeToggle");
    expect(landingSource).not.toMatch(/Brikken|Flit|Kitty|Opus|BUILD WITH US/);
  });
});
