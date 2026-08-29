import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { replaceExactRange, validateAssistApply } from "./assist-apply";
import { parseJsonBackup, projectFromBackup } from "./backup";
import { recordAuditEvent, listAuditEvents, auditContainsManuscriptBody } from "./collaboration";
import { buildContract, buildJsonBackup } from "./export";
import { PRESET_INCLUDE } from "./export-presets";
import { selectedTextHash } from "./checksum";
import type { Project } from "./types";

function projectFixture(): Project {
  return {
    id: "p1",
    title: "작품",
    topic: "",
    genre: "판타지",
    logline: "한 줄",
    premise: "전제",
    toneTags: ["차분"],
    characters: [{ name: "세린", role: "주인공", note: "기록관" }],
    episodeSeeds: [],
    sources: [],
    candidates: [
      {
        id: "canon-1",
        kind: "setting",
        title: "기록관",
        statement: "문은 밤에만 바뀐다.",
        tags: [],
        confidence: 1,
        confidenceSource: "local",
        evidence: [],
        status: "approved",
        origin: "local",
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "fs-1",
        kind: "foreshadowing",
        title: "문",
        statement: "세 번째 문이 열리면 끝난다.",
        tags: [],
        confidence: 1,
        confidenceSource: "local",
        evidence: [],
        status: "approved",
        origin: "local",
        createdAt: 1,
        updatedAt: 1,
      },
    ],
    reviews: [],
    answers: [],
    creationMode: "manuscript",
    manuscripts: [
      { id: "c1", title: "1화", order: 0, content: "첫 회 원문", version: 1, createdAt: 1, updatedAt: 1 },
      { id: "c2", title: "2화", order: 1, content: "둘째 회 원문", version: 1, createdAt: 1, updatedAt: 1 },
      { id: "c3", title: "3화", order: 2, content: "셋째 회 원문", version: 1, createdAt: 1, updatedAt: 1 },
    ],
    manuscriptRevisions: [],
    createdAt: 1,
    updatedAt: 1,
    genesisProvider: "local",
    genesisFallback: true,
  };
}

describe("ATW-301 export presets", () => {
  it("builds different section sets per preset", () => {
    const project = projectFixture();
    const contest = buildContract(project, undefined, { preset: "contest", manuscripts: true, chapterIds: ["c1"] });
    const review = buildContract(project, undefined, { preset: "cp-review", manuscripts: true, chapterIds: ["c1"] });
    const serial = buildContract(project, undefined, { preset: "serial-proposal", chapterIds: ["c1"] });
    const contestHeads = contest.sections.map((section) => section.heading);
    const reviewHeads = review.sections.map((section) => section.heading);
    const serialHeads = serial.sections.map((section) => section.heading);
    expect(contestHeads).toContain("등장인물");
    expect(contestHeads).not.toContain("복선 원장");
    expect(contestHeads).not.toContain("핵심 설정");
    expect(reviewHeads).toContain("복선 원장");
    expect(reviewHeads).toContain("핵심 설정");
    expect(serialHeads).toContain("회차 개요");
    expect(serialHeads).not.toContain("1화");
    expect(PRESET_INCLUDE.contest.foreshadowing).toBe(false);
    expect(PRESET_INCLUDE["cp-review"].foreshadowing).toBe(true);
  });

  it("keeps 1-3화 manuscript order for INT-007", () => {
    const contract = buildContract(projectFixture(), undefined, {
      preset: "contest",
      include: { ...PRESET_INCLUDE.contest, manuscripts: true },
      chapterIds: ["c1", "c2", "c3"],
    });
    const headings = contract.sections.filter((section) => ["1화", "2화", "3화"].includes(section.heading));
    expect(headings.map((section) => section.body)).toEqual(["첫 회 원문", "둘째 회 원문", "셋째 회 원문"]);
  });
});

describe("ATW-302 backup restore", () => {
  it("round-trips chapter and setting counts without secrets", () => {
    const backup = buildJsonBackup(projectFixture());
    const json = JSON.stringify(backup);
    expect(json).not.toMatch(/token|cookie|password|authorization/i);
    const parsed = parseJsonBackup(backup);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const restored = projectFromBackup(parsed.backup);
    expect(restored.manuscripts).toHaveLength(3);
    expect(restored.candidates).toHaveLength(2);
  });

  it("rejects backup JSON that carries auth fields", () => {
    const parsed = parseJsonBackup({
      title: "x",
      manuscripts: [{ id: "c1", title: "1화", order: 0, content: "본문" }],
      revisions: [],
      settings: [],
      sources: [],
      cookie: "session=abc",
    });
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.error).toContain("인증");
  });
});

describe("ATW-304 suggestion accept uses the snapshot range", () => {
  it("replaces only the noted span and rejects a moved selection", () => {
    const content = "첫 회 원문 뒤";
    const start = 0;
    const end = 3;
    const selected = content.slice(start, end);
    const next = replaceExactRange(content, start, end, "첫 회차");
    expect(next).toBe("첫 회차 원문 뒤");
    const snapshot = {
      suggestionId: "sug_1",
      projectId: "p1",
      chapterId: "c1",
      chapterVersion: 1,
      selectionStart: start,
      selectionEnd: end,
      selectedText: selected,
      selectedTextHash: selectedTextHash(selected),
      action: "polish" as const,
      createdAt: 1,
      expiresAt: Date.now() + 60_000,
    };
    expect(validateAssistApply({
      snapshot,
      chapterId: "c1",
      chapterVersion: 1,
      chapterContent: "다른 문장 원문 뒤",
      alternative: "첫 회차",
    }).ok).toBe(false);
  });
});

describe("ATW-305 audit events omit manuscript bodies", () => {
  const dirs: string[] = [];
  afterEach(async () => {
    delete process.env.DATABASE_URL;
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it("stores candidate id and range hash only", async () => {
    const dir = await mkdtemp(join(tmpdir(), "atlas2-audit-"));
    dirs.push(dir);
    process.env.ATLAS2_DATA_DIR = dir;
    delete process.env.DATABASE_URL;
    const marker = "LONG_SERIAL_RAW_BODY_SHOULD_NOT_APPEAR";
    const event = await recordAuditEvent({
      projectId: "p1",
      actorId: "owner",
      action: "canon.approve",
      candidateId: "canon-1",
    });
    expect(event.candidateId).toBe("canon-1");
    expect(auditContainsManuscriptBody(event, [marker, "첫 회 원문"])).toBe(false);
    const listed = await listAuditEvents("p1");
    expect(listed[0]?.candidateId).toBe("canon-1");
    expect(JSON.stringify(listed)).not.toContain(marker);
  });
});
