import { describe, expect, it } from "vitest";
import { approvedCanonFacts, groupCanonByTitle, searchBibleGroups } from "./bible-index";
import { formatSourceCitation } from "./citation";
import { extractFallback, inferGenre } from "./engine";
import { buildContract, renderMarkdown } from "./export";
import { buildSource, extractFile } from "./text";
import { extractHwpxText, findEpisodeHeadings, multiEpisodeNotice, repairPdfNovelText } from "./novel-import";
import { CANDIDATE_ACTION, candidateStatusLabel, PENDING_INBOX_LABEL } from "./studio-copy";
import { studioHref } from "./studio-url";
import { buildHwpx } from "./test-helpers/zip-fixture";
import type { ManuscriptChapter, Project } from "./types";

// 테스트용으로 새로 쓴 예문입니다. 실제 작가의 원고가 아닙니다.
const FIVE_EPISODES = `200000000 / 홍길동
<탑에서 만난 마왕과 함께 돌아왔다.>
1화
잿빛 안개가 탑을 휘감았다. 도현이 마왕과 마주 섰다.
도현은 왕국의 마지막 기사였다. 도현은 등불을 높이 들었다.
마왕은 한 발 물러났다. 마왕은 창으로 바닥을 짚었다.
마왕은 낮게 웃었다. 도현은 물러서지 않았다.
2화
푸른 도포. 청운관 문하생의 차림이었다.
3화
도현은 등불부터 찾았다.
4화
유진이 이름을 불렀다.
5화
검은 안개다.
`;

const SYSTEM_PDFTOTEXT = `#1화
[SYSTEM] <루미나드 : 별빛 아카
데미>의 40번째 관문을 통과했습
니다!
꼬박 삼 년이 걸렸다. 길드의 헌터 중에서 이곳까지 온 사람은 없었다.
[SYSTEM] 수료까지 남은 관문은 하나입니다!
`;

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

describe("R0 writer protocol", () => {
  it("HWPX: import → continue → find 도현 → inbox → export", () => {
    const extracted = extractHwpxText(buildHwpx(FIVE_EPISODES));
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

  it("PDF text: 1화 시스템 판타지가 열리고 루미나드를 찾는다", () => {
    const extracted = { text: repairPdfNovelText(SYSTEM_PDFTOTEXT) };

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
