import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { importSourceText } from "./atlas-engine";
import {
  persistEvidenceSource,
  persistCanonDecision,
  readWorkspacePatch,
  writeWorkspacePatch
} from "./atlas-store";

const tempRoots: string[] = [];

async function tempWorkspacePath() {
  const root = await mkdtemp(join(tmpdir(), "atlas-store-"));
  tempRoots.push(root);
  return join(root, "nested", "workspace.json");
}

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("atlas workspace store", () => {
  it("returns an empty workspace patch when no persisted file exists", async () => {
    const filePath = await tempWorkspacePath();

    await expect(readWorkspacePatch(filePath)).resolves.toEqual({
      sources: [],
      canonFacts: []
    });
  });

  it("writes and reloads a workspace patch from disk", async () => {
    const filePath = await tempWorkspacePath();
    const analysis = importSourceText({
      label: "업로드 메모",
      text: "검은 반지는 재단 기록실 출입 권한이다."
    });

    await writeWorkspacePatch(
      {
        sources: [analysis.source],
        canonFacts: []
      },
      filePath
    );

    const persisted = await readWorkspacePatch(filePath);
    expect(persisted.sources[0]?.label).toBe("업로드 메모");
    expect(persisted.canonFacts).toEqual([]);
  });

  it("persists approved canon decisions with source evidence and deduplicates repeats", async () => {
    const filePath = await tempWorkspacePath();
    const analysis = importSourceText({
      label: "작가 승인 메모",
      text: "강서준은 6화까지 회귀 사실을 모른다."
    });
    const candidate = analysis.candidates[0];
    expect(candidate).toBeDefined();

    await persistCanonDecision(
      {
        source: analysis.source,
        candidate: candidate!,
        decision: "approve"
      },
      filePath
    );
    await persistCanonDecision(
      {
        source: analysis.source,
        candidate: candidate!,
        decision: "approve"
      },
      filePath
    );

    const persisted = await readWorkspacePatch(filePath);
    expect(persisted.sources).toHaveLength(1);
    expect(persisted.canonFacts).toHaveLength(1);
    expect(persisted.canonFacts[0]).toMatchObject({
      subject: "강서준",
      status: "confirmed",
      sourceId: analysis.source.id
    });
  });

  it("persists source evidence without requiring canon approval and deduplicates repeats", async () => {
    const filePath = await tempWorkspacePath();
    const analysis = importSourceText({
      label: "후보 없는 세계관 메모",
      text: "비 오는 날의 캠퍼스 정문은 늘 닫혀 있다."
    });

    await persistEvidenceSource(analysis.source, filePath);
    await persistEvidenceSource(analysis.source, filePath);

    const persisted = await readWorkspacePatch(filePath);
    expect(persisted.sources).toHaveLength(1);
    expect(persisted.sources[0]).toMatchObject({
      id: analysis.source.id,
      label: "후보 없는 세계관 메모"
    });
    expect(persisted.canonFacts).toEqual([]);
  });

  it("preserves generated project metadata when appending sources", async () => {
    const filePath = await tempWorkspacePath();
    await writeWorkspacePatch(
      {
        project: {
          title: "유리 온실의 맹세",
          genre: "여성향 BL 회귀 미스터리",
          positioning: "주제 입력에서 생성된 신규 프로젝트",
          logline: "온실에서 죽은 주인공이 하루 전으로 돌아와 맹세의 진짜 의미를 추적한다.",
          target: "회귀, 미스터리, 후회 관계를 선호하는 독자",
          characters: [],
          episodeBeats: [],
          foreshadowing: [],
          readerComments: []
        },
        sources: [],
        canonFacts: []
      },
      filePath
    );
    const analysis = importSourceText({
      label: "온실 단서",
      text: "깨진 유리 조각은 온실 열쇠와 연결된다."
    });

    await persistEvidenceSource(analysis.source, filePath);

    const persisted = await readWorkspacePatch(filePath);
    expect(persisted.project?.title).toBe("유리 온실의 맹세");
    expect(persisted.sources[0]?.label).toBe("온실 단서");
  });

  it("marks canon facts as needing revalidation when their source text changes", async () => {
    const filePath = await tempWorkspacePath();
    const analysis = importSourceText({
      label: "검은 반지 메모",
      text: "검은 반지는 재단 기록실 출입 권한이다."
    });
    const candidate = analysis.candidates[0];
    expect(candidate).toBeDefined();
    await persistCanonDecision(
      {
        source: analysis.source,
        candidate: candidate!,
        decision: "approve"
      },
      filePath
    );

    await writeWorkspacePatch(
      {
        sources: [
          {
            ...analysis.source,
            text: "검은 반지는 단순 장식품이다.",
            spans: []
          }
        ],
        canonFacts: (await readWorkspacePatch(filePath)).canonFacts
      },
      filePath
    );

    const persisted = await readWorkspacePatch(filePath);
    expect(persisted.canonFacts[0]).toMatchObject({
      subject: "검은 반지",
      status: "needs_revalidation"
    });
  });
});
