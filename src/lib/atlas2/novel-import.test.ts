import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { extractFile, suggestManuscriptTitles } from "./text";
import {
  chaptersFromManuscript,
  extractHwpxText,
  hwpxXmlToText,
  repairPdfNovelText,
  resolvePdfToTextBin,
  splitWebNovelChapters,
} from "./novel-import";

const SYSTEM_PDFTOTEXT = `#1화
[SYSTEM] <루미나드 : 별빛 아카
데미>의 40번째 관문을 통과했습
니다!
꼬박 삼 년이 걸렸다.
매일 밤 같은 문을 두드린 끝에
마침내 잃어버린 열쇠가 눈앞에
나타났다.
[SYSTEM] 수료까지 남은 관문은 단 하
나입니다!
“이제야……!”
나는 숨을 고르며 낡은 등잔에 불
을 붙이고 천천히 의자에 앉았다.
아마도 이 세계의 40번째 관

문을 넘은 사람은 온 대륙에서 나 하나
뿐일 것이다.
[SYSTEM] 점검 중입니다. 남
은 시간 : 06:00:00
“관문 하나 넘을 때마다 점검이라
니, 여전하구나.”
`;

const MAWANG_BODY = `200000000 / 홍길동
<탑에서 만난 마왕과 함께 돌아왔다.>

1화

잿빛 안개가 탑을 휘감았다. 도현이 마왕과 마주 섰다.

2화

푸른 도포. 청운관 문하생의 차림이었다.

3화

도현은 등불부터 찾았다.

4화

유진이 이름을 불렀다.

5화

검은 안개다.
`;

const REAL_DIR = join(process.cwd(), "demo-assets/real-manuscripts");
const REAL_HWPX = join(REAL_DIR, "탑에서 만난 마왕과 함께 돌아왔다 5화.hwpx");
const SAMPLE_SYSTEM_PDF = join(REAL_DIR, "200000001_김작가_원고.pdf");
const REAL_MAWANG_PDF = join(REAL_DIR, "탑에서 만난 마왕과 함께 돌아왔다 5화.pdf");

describe("repairPdfNovelText", () => {
  it("rejoins phone-layout wraps and keeps SYSTEM / dialogue blocks", () => {
    const repaired = repairPdfNovelText(SYSTEM_PDFTOTEXT);
    expect(repaired).toContain("#1화");
    expect(repaired).toContain("[SYSTEM] <루미나드 : 별빛 아카데미>의 40번째 관문을 통과했습니다!");
    expect(repaired).toContain("눈앞에 나타났다.");
    expect(repaired).toContain("관문을 넘은 사람");
    expect(repaired).toMatch(/06:00:00\n\n“관문 하나/);
    expect(repaired.split("\n\n")[0]).toBe("#1화");
  });
});

describe("splitWebNovelChapters", () => {
  it("keeps preamble out of chapter 1 and splits 1화 through 5화", () => {
    const split = splitWebNovelChapters(MAWANG_BODY);
    expect(split.foundHeadings).toBe(true);
    expect(split.workTitle).toBe("탑에서 만난 마왕과 함께 돌아왔다");
    expect(split.chapters.map((chapter) => chapter.title)).toEqual(["1화", "2화", "3화", "4화", "5화"]);
    expect(split.chapters[0].content).toContain("도현이 마왕과 마주했다");
    expect(split.chapters[0].content).not.toContain("홍길동");
    expect(split.chapters[1].content).toContain("화파");
    expect(split.chapters[4].content).toContain("검은 안개");
  });

  it("treats #1화 as a single episode heading", () => {
    const split = splitWebNovelChapters(repairPdfNovelText(SYSTEM_PDFTOTEXT));
    expect(split.foundHeadings).toBe(true);
    expect(split.chapters).toHaveLength(1);
    expect(split.chapters[0].title).toBe("1화");
    expect(split.chapters[0].content).toContain("[SYSTEM]");
    expect(split.chapters[0].content).not.toMatch(/^#?1화/);
  });
});

describe("suggestManuscriptTitles for web-novel files", () => {
  it("does not take 5화 from the filename when the body has 1화-5화", () => {
    expect(suggestManuscriptTitles("탑에서 만난 마왕과 함께 돌아왔다 5화.pdf", MAWANG_BODY, "pdf")).toMatchObject({
      suggestedProjectTitle: "탑에서 만난 마왕과 함께 돌아왔다",
      suggestedChapterTitle: "1화",
      suggestionSource: "chapter-heading",
    });
  });

  it("uses the first 화 heading instead of a short #1화 first line as the project title", () => {
    const text = repairPdfNovelText(SYSTEM_PDFTOTEXT);
    expect(suggestManuscriptTitles("200000001_김작가_원고.pdf", text, "pdf")).toMatchObject({
      suggestedProjectTitle: "200000001 김작가 원고",
      suggestedChapterTitle: "1화",
      suggestionSource: "chapter-heading",
    });
  });
});

describe("hwpxXmlToText", () => {
  it("emits one paragraph per hp:p and unescapes titles", () => {
    const xml = [
      '<hp:p><hp:run><hp:t>200000000 / 홍길동</hp:t></hp:run></hp:p>',
      '<hp:p><hp:run><hp:t>&lt;탑에서 만난 마왕과 함께 돌아왔다.&gt;</hp:t></hp:run></hp:p>',
      '<hp:p><hp:run><hp:t>1화</hp:t></hp:run></hp:p>',
      '<hp:p><hp:run><hp:t>도현은 마왕에게 다가섰다.</hp:t></hp:run></hp:p>',
    ].join("");
    expect(hwpxXmlToText(xml)).toBe([
      "200000000 / 홍길동",
      "<탑에서 만난 마왕과 함께 돌아왔다.>",
      "1화",
      "도현은 마왕에게 다가섰다.",
    ].join("\n\n"));
  });
});

describe("real writer manuscripts", () => {
  it.skipIf(!existsSync(REAL_HWPX))("extracts 홍길동 HWPX into five chapters", () => {
    const extracted = extractHwpxText(readFileSync(REAL_HWPX));
    expect(extracted.ok).toBe(true);
    if (!extracted.ok) return;
    const chapters = chaptersFromManuscript(extracted.text);
    expect(chapters.map((chapter) => chapter.title)).toEqual(["1화", "2화", "3화", "4화", "5화"]);
    expect(extracted.text).toContain("<탑에서 만난 마왕과 함께 돌아왔다.>");
    expect(chapters[0].content).toContain("도현");
    expect(chapters[4].content).toMatch(/검은 안개/);
    expect(suggestManuscriptTitles("탑에서 만난 마왕과 함께 돌아왔다 5화.hwpx", extracted.text, "hwpx")).toMatchObject({
      suggestedProjectTitle: "탑에서 만난 마왕과 함께 돌아왔다",
      suggestedChapterTitle: "1화",
    });
  });

  it.skipIf(!existsSync(SAMPLE_SYSTEM_PDF) || !resolvePdfToTextBin())("extracts 김작가 PDF when pdftotext is available", () => {
    const extracted = extractFile("200000001_김작가_원고.pdf", readFileSync(SAMPLE_SYSTEM_PDF));
    expect(extracted.ok).toBe(true);
    if (!extracted.ok) return;
    expect(extracted.kind).toBe("pdf");
    expect(extracted.text).toContain("[SYSTEM] <루미나드 : 별빛 아카데미>");
    expect(extracted.text).toContain("통과했습니다!");
    const chapters = chaptersFromManuscript(extracted.text);
    expect(chapters).toHaveLength(1);
    expect(chapters[0].title).toBe("1화");
  });

  it.skipIf(!existsSync(REAL_MAWANG_PDF) || !resolvePdfToTextBin())("extracts 홍길동 PDF into five chapters when pdftotext is available", () => {
    const extracted = extractFile("탑에서 만난 마왕과 함께 돌아왔다 5화.pdf", readFileSync(REAL_MAWANG_PDF));
    expect(extracted.ok).toBe(true);
    if (!extracted.ok) return;
    const chapters = chaptersFromManuscript(extracted.text);
    expect(chapters.map((chapter) => chapter.title)).toEqual(["1화", "2화", "3화", "4화", "5화"]);
    expect(chapters[0].content.length).toBeGreaterThan(1000);
  });
});
