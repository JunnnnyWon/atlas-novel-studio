import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { extractFile, suggestManuscriptTitles } from "./text";
import { buildZip } from "./test-helpers/zip-fixture";
import {
  docxXmlToText,
  extractHwpxText,
  findEpisodeHeadings,
  hwpxXmlToText,
  manuscriptPreviewWarnings,
  multiEpisodeNotice,
  parseEpisodeHeading,
  repairPdfNovelText,
  resolvePdfToTextBin,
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

describe("parseEpisodeHeading", () => {
  it.each([
    ["1화", "1화"],
    ["# 1화", "1화"],
    ["#1화", "1화"],
    ["제1화", "1화"],
    ["제 12 화", "12화"],
    ["3화 만남", "3화 만남"],
    ["3화 - 만남", "3화 만남"],
    ["3화. 만남", "3화 만남"],
    ["[4화]", "4화"],
    ["【5화】 귀환", "5화 귀환"],
    ["7회", "7회"],
    ["EP.2", "EP.2"],
    ["Episode 3 시작", "EP.3 시작"],
    ["프롤로그", "프롤로그"],
    ["외전 2", "외전 2"],
  ])("recognises %s", (line, label) => {
    expect(parseEpisodeHeading(line)).toBe(label);
  });

  it.each([
    "3화 만에 끝났다.",
    "3화에서 그는 검을 들었다",
    "“1화부터 다시 봐.”",
    "1화 그날 이후 나는 매일같이 같은 꿈을 꾸었고 그것은 아주 긴 이야기였다",
    "그는 1화를 읽었다.",
  ])("ignores prose: %s", (line) => {
    expect(parseEpisodeHeading(line)).toBeNull();
  });
});

describe("multi-episode notice (one file is one chapter)", () => {
  it("warns when a file holds several episode headings in mixed formats", () => {
    const text = "프롤로그\n서문\n\n제1화 시작\n본문\n\n[2화]\n본문\n\nEP.3\n본문";
    expect(findEpisodeHeadings(text).map((heading) => heading.label)).toEqual(["프롤로그", "1화 시작", "2화", "EP.3"]);
    const notice = multiEpisodeNotice(text);
    expect(notice).toContain("4개");
    expect(notice).toContain("한 화씩");
    expect(notice).toContain("회차 나누기");
  });

  it("stays quiet for a single episode file", () => {
    expect(multiEpisodeNotice("1화\n도현이 검을 들었다.")).toBeNull();
    expect(manuscriptPreviewWarnings("hwpx", "1화\n도현이 검을 들었다.")).toEqual([]);
  });

  it("warns about very long single-heading files", () => {
    expect(multiEpisodeNotice(`1화\n${"가".repeat(31_000)}`)).toContain("한 화 분량보다");
  });

  it("finds the five headings in the 홍길동 sample", () => {
    expect(multiEpisodeNotice(MAWANG_BODY)).toContain("5개");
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

describe("suggestManuscriptTitles when the file starts with the heading", () => {
  it("does not use the episode heading as the work title", () => {
    expect(suggestManuscriptTitles("1화_10화.hwpx", "제 1화\n\n쾅쾅쾅!", "hwpx")).toMatchObject({
      suggestedProjectTitle: "새 작품",
      suggestedChapterTitle: "1화",
    });
    expect(suggestManuscriptTitles("헌터의 집_1화.hwpx", "제 1화\n\n쾅쾅쾅!", "hwpx").suggestedProjectTitle).toBe("헌터의 집");
  });
});

describe("hwpxXmlToText structure", () => {
  it("keeps line breaks and tabs inside a paragraph", () => {
    const xml = '<hp:p><hp:run><hp:t>첫 줄<hp:lineBreak/>둘째 줄<hp:tab width="4000"/>탭 뒤</hp:t></hp:run></hp:p>';
    expect(hwpxXmlToText(xml)).toBe("첫 줄\n둘째 줄\t탭 뒤");
  });

  it("emits table cells as separate paragraphs instead of gluing them onto the outer text", () => {
    const xml = [
      '<hp:p><hp:run><hp:t>표 앞 문장.</hp:t><hp:tbl><hp:tr>',
      '<hp:tc><hp:subList><hp:p><hp:run><hp:t>이름</hp:t></hp:run></hp:p></hp:subList></hp:tc>',
      '<hp:tc><hp:subList><hp:p><hp:run><hp:t>도현</hp:t></hp:run></hp:p></hp:subList></hp:tc>',
      '</hp:tr></hp:tbl></hp:run></hp:p>',
      '<hp:p><hp:run><hp:t>표 뒤 문장.</hp:t></hp:run></hp:p>',
    ].join("");
    expect(hwpxXmlToText(xml).split("\n\n")).toEqual(["표 앞 문장.", "이름", "도현", "표 뒤 문장."]);
  });

  it("drops page headers and footers but keeps body text", () => {
    const xml = [
      '<hp:p><hp:run><hp:ctrl><hp:header><hp:subList><hp:p><hp:run><hp:t>머리말 작품명</hp:t></hp:run></hp:p></hp:subList></hp:header></hp:ctrl>',
      '<hp:t>본문 첫 문장.</hp:t></hp:run></hp:p>',
    ].join("");
    expect(hwpxXmlToText(xml)).toBe("본문 첫 문장.");
  });

  it("preserves leading indentation and multiple spaces", () => {
    expect(hwpxXmlToText('<hp:p><hp:run><hp:t>  들여 쓴  문장</hp:t></hp:run></hp:p>')).toBe("  들여 쓴  문장");
  });

  it("reads every section from an HWPX whose zip uses directory entries and data descriptors", () => {
    const section = (text: string) => `<hs:sec><hp:p><hp:run><hp:t>${text}</hp:t></hp:run></hp:p></hs:sec>`;
    const zip = buildZip([
      { name: "mimetype", body: "application/hwp+zip", method: 0 },
      { name: "Contents/", method: 0 },
      { name: "Contents/section0.xml", body: section("1화 본문"), dataDescriptor: true },
      { name: "Contents/section1.xml", body: section("이어지는 본문") },
    ]);
    expect(extractHwpxText(zip)).toEqual({ ok: true, kind: "hwpx", text: "1화 본문\n\n이어지는 본문" });
  });
});

describe("docxXmlToText", () => {
  it("keeps w:br line breaks, run tabs and numeric entities, and skips tab stops and deleted text", () => {
    const xml = [
      '<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr>',
      '<w:r><w:t>첫 줄</w:t><w:br/><w:t xml:space="preserve">둘째&#xA0;줄</w:t><w:tab/><w:t>탭</w:t></w:r>',
      '<w:del><w:r><w:delText>지운 글</w:delText></w:r></w:del></w:p>',
      '<w:p><w:r><w:t>&lt;제목&gt; &amp; 끝</w:t></w:r></w:p>',
    ].join("");
    expect(docxXmlToText(xml)).toBe("첫 줄\n둘째 줄\t탭\n<제목> & 끝");
  });

  it("extracts a .docx file through the shared zip reader", () => {
    const zip = buildZip([
      { name: "word/", method: 0 },
      { name: "word/document.xml", body: '<w:document><w:body><w:p><w:r><w:t>원고 본문</w:t></w:r></w:p></w:body></w:document>', dataDescriptor: true },
    ]);
    expect(extractFile("draft.docx", zip)).toEqual({ ok: true, kind: "docx", text: "원고 본문" });
  });
});

describe("real writer manuscripts", () => {
  it.skipIf(!existsSync(REAL_HWPX))("extracts 홍길동 HWPX whole and flags its five episode headings", () => {
    const extracted = extractHwpxText(readFileSync(REAL_HWPX));
    expect(extracted.ok).toBe(true);
    if (!extracted.ok) return;
    expect(findEpisodeHeadings(extracted.text).map((heading) => heading.label)).toEqual(["1화", "2화", "3화", "4화", "5화"]);
    expect(multiEpisodeNotice(extracted.text)).toContain("5개");
    expect(extracted.text).toContain("<탑에서 만난 마왕과 함께 돌아왔다.>");
    expect(extracted.text).toContain("도현");
    expect(extracted.text).toMatch(/검은 안개/);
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
    expect(multiEpisodeNotice(extracted.text)).toBeNull();
  });

  it.skipIf(!existsSync(REAL_MAWANG_PDF) || !resolvePdfToTextBin())("extracts 홍길동 PDF whole and flags its five episode headings", () => {
    const extracted = extractFile("탑에서 만난 마왕과 함께 돌아왔다 5화.pdf", readFileSync(REAL_MAWANG_PDF));
    expect(extracted.ok).toBe(true);
    if (!extracted.ok) return;
    expect(findEpisodeHeadings(extracted.text).map((heading) => heading.label)).toEqual(["1화", "2화", "3화", "4화", "5화"]);
    expect(extracted.text.length).toBeGreaterThan(5000);
  });
});

describe("splitTargetIndexes", () => {
  it("skips a heading that only has the work title above it", async () => {
    const { splitTargetIndexes } = await import("./episode-headings");
    const body = "본문 문장이 충분히 길게 이어진다. ".repeat(20);
    const blocks = ["안개 섬의 마지막 항해사", "", "제 1 화", body, "제 2 화", body, "제 3 화", body];
    expect(splitTargetIndexes(blocks)).toEqual([{ index: 4, label: "2화" }, { index: 6, label: "3화" }]);
  });

  it("offers a heading that follows real body text", async () => {
    const { splitTargetIndexes } = await import("./episode-headings");
    const blocks = ["1화", "본문 ".repeat(120), "2화", "본문"];
    expect(splitTargetIndexes(blocks)).toEqual([{ index: 2, label: "2화" }]);
  });
});
