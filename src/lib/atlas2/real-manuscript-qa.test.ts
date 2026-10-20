import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { approvedCanonFacts, groupCanonByTitle, searchBibleGroups } from "./bible-index";
import { formatSourceCitation } from "./citation";
import { extractFallback, inferGenre } from "./engine";
import { buildContract, renderMarkdown } from "./export";
import { buildSource, extractFile } from "./text";
import { extractHwpxText, findEpisodeHeadings, multiEpisodeNotice, resolvePdfToTextBin } from "./novel-import";
import { CANDIDATE_ACTION, candidateStatusLabel, PENDING_INBOX_LABEL } from "./studio-copy";
import { studioHref } from "./studio-url";
import type { ManuscriptChapter, Project } from "./types";

const REAL_DIR = join(process.cwd(), "demo-assets/real-manuscripts");
const REAL_HWPX = join(REAL_DIR, "탑에서 만난 마왕과 함께 돌아왔다 5화.hwpx");
const SAMPLE_SYSTEM_PDF = join(REAL_DIR, "200000001_김작가_원고.pdf");

function chapter(partial: Pick<ManuscriptChapter, "id" | "title" | "order" | "content">): ManuscriptChapter {
  return { version: 1, createdAt: 1, updatedAt: 1, ...partial };
}

function projectFromChapters(title: string, chapters: { title: string; content: string }[], genre: string): Project {
  const manuscripts = chapters.map((item, index) => chapter({
    id: `ch-${index + 1}`,
    title: item.title,
    order: index,
    content: item.content,
  }));
  return {
    id: "qa-project",
    title,
    topic: title,
    genre,
    logline: "",
    premise: "",
    toneTags: [],
    characters: [],
    episodeSeeds: [],
    sources: [],
    candidates: [],
    reviews: [],
    answers: [],
    creationMode: "manuscript",
    manuscripts,
    manuscriptRevisions: [],
    createdAt: 1,
    updatedAt: 1,
    genesisProvider: "local",
    genesisFallback: true,
    overviewStatus: "empty",
  };
}

describe("R0 writer protocol on real manuscripts", () => {
  it.skipIf(!existsSync(REAL_HWPX))("홍길동 HWPX: import → continue → find 도현 → inbox → export", () => {
    const extracted = extractHwpxText(readFileSync(REAL_HWPX));
    expect(extracted.ok).toBe(true);
    if (!extracted.ok) return;

    // 2. 쓰던 원고 이어 쓰기 — 파일 하나는 회차 하나로 저장된다. 다섯 화가 든 파일은
    //    경고를 보여 주고, 작가가 편집기에서 직접 나눈다(여기서는 제목 줄 위치로 나눈 결과를 재현).
    expect(multiEpisodeNotice(extracted.text)).toContain("5개");
    const lines = extracted.text.split("\n");
    const headings = findEpisodeHeadings(extracted.text);
    const chapters = headings.map((heading, index) => ({
      title: heading.label,
      content: lines.slice(heading.line + 1, headings[index + 1]?.line ?? lines.length).join("\n").trim(),
    }));
    expect(chapters.map((item) => item.title)).toEqual(["1화", "2화", "3화", "4화", "5화"]);
    const continued = chapters.map((item, index) => (
      index === 0
        ? { ...item, content: `${item.content}\n\n이어서, 도현은 아직 마왕의 그림자를 떠올리고 있었다.` }
        : item
    ));
    expect(continued[0].content).toContain("이어서, 도현은");
    expect(continued[0].content).not.toContain("2화");

    const genre = inferGenre(extracted.text.slice(0, 8_000));
    expect(genre).toMatch(/판타지|환생|무협/);
    const project = projectFromChapters("탑에서 만난 마왕과 함께 돌아왔다", continued, genre);

    // 3. 설정 하나 찾기 — 도현 / 마왕
    const source = buildSource({
      id: "src-ch1",
      ordinal: 1,
      label: `${project.manuscripts[0].title} · 분석본 v1`,
      kind: "manuscript",
      text: project.manuscripts[0].content || "",
      createdAt: 1,
    });
    const analyzed: Project = { ...project, sources: [source] };
    const pending = extractFallback(analyzed, source.id, 1);
    expect(pending.length).toBeGreaterThan(0);
    expect(pending.every((item) => item.status === "pending")).toBe(true);
    const titles = pending.map((item) => item.title).join(" ");
    expect(titles).toMatch(/도현/);
    expect(titles).toMatch(/마왕/);

    // 4. 확인 대기 화면 해석
    expect(candidateStatusLabel("pending")).toBe("확인 대기");
    expect(CANDIDATE_ACTION.approve).toBe("맞아요");
    expect(CANDIDATE_ACTION.reject).toBe("아니에요");
    expect(PENDING_INBOX_LABEL).toBe("새로 찾은 설정");
    expect(studioHref(project.id, project.manuscripts[0].id, { inbox: true })).toContain("inbox=1");

    const citation = formatSourceCitation({
      label: source.label,
      start: source.spans[0]?.start ?? 0,
      end: source.spans[0]?.end ?? 8,
      sourceText: source.text,
    });
    expect(citation).toMatch(/1화 · \d+번째 문단/);
    expect(citation).not.toMatch(/번째 글자/);

    // 5. 공모전 자료 — 맞아요 한 설정만 들어가고, 회차는 원고에서 채운다.
    const approved = pending
      .filter((item) => /도현|마왕/.test(item.title))
      .map((item) => ({ ...item, status: "approved" as const }));
    const ready: Project = { ...analyzed, candidates: approved };
    const groups = groupCanonByTitle(approvedCanonFacts(ready.candidates));
    expect(searchBibleGroups(groups, "도현").some((group) => group.title.includes("도현"))).toBe(true);

    const markdown = renderMarkdown(buildContract(ready));
    expect(markdown).toContain("탑에서 만난 마왕과 함께 돌아왔다");
    expect(markdown).toContain("도현");
    expect(markdown).toContain("1화");
    expect(markdown).toContain("5화");
    expect(markdown).toContain("제출 패키지");
  });

  it.skipIf(!existsSync(SAMPLE_SYSTEM_PDF) || !resolvePdfToTextBin())("김작가 PDF: 1화 시스템 판타지가 열리고 루미나드를 찾는다", () => {
    const extracted = extractFile("200000001_김작가_원고.pdf", readFileSync(SAMPLE_SYSTEM_PDF));
    expect(extracted.ok).toBe(true);
    if (!extracted.ok) return;

    expect(multiEpisodeNotice(extracted.text)).toBeNull();
    const chapters = [{ title: "1화", content: extracted.text.replace(/^#?1화\s*/, "") }];
    expect(extracted.text).toContain("[SYSTEM]");
    expect(inferGenre(extracted.text)).toBe("현대 판타지");

    const source = buildSource({
      id: "src-system",
      ordinal: 1,
      label: "1화 · 분석본 v1",
      kind: "manuscript",
      text: chapters[0].content,
      createdAt: 1,
    });
    const pending = extractFallback({
      ...projectFromChapters("루미나드", chapters, "현대 판타지"),
      sources: [source],
    }, source.id, 1);
    const haystack = pending.map((item) => `${item.title} ${item.statement}`).join("\n");
    expect(haystack).toMatch(/루미나드/);

    const citation = formatSourceCitation({
      label: source.label,
      start: source.spans[0]?.start ?? 0,
      end: source.spans[0]?.end ?? 8,
      sourceText: source.text,
    });
    expect(citation).toMatch(/1화 · \d+번째 문단/);
  });

  it("rejects leftover HWP binaries instead of pretending to read them", () => {
    const result = extractFile("200000001_김작가_원고.hwp", Buffer.from("OLE"));
    expect(result).toMatchObject({ ok: false, reason: "unsupported-hwp" });
  });
});
