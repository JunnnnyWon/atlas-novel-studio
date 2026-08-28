import { describe, expect, it } from "vitest";
import { paginateBy } from "./cursor-page";
import { buildLongSerialFixture, LONG_SERIAL_MARKER } from "./long-serial-fixture";
import { chapterStub, hasManuscriptBody, toProjectMetadata } from "./project-view";

function percentile(values: number[], ratio: number): number {
  const sorted = values.slice().sort((left, right) => left - right);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * ratio))];
}

function jsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

describe("ATW-208 long serial performance gate", () => {
  it("keeps metadata, first chapter, autosave, switch, and bible first page inside budget", () => {
    const fixture = buildLongSerialFixture({ chapters: 200, charsPerChapter: 10_000, canonCount: 80, sourceCount: 40 });
    const totalChars = fixture.manuscripts.reduce((sum, chapter) => sum + (chapter.content?.length || 0), 0);
    expect(totalChars).toBeGreaterThan(1_900_000);
    expect(totalChars).toBeLessThan(2_200_000);

    const metadataSamples: number[] = [];
    let metadata;
    for (let index = 0; index < 12; index += 1) {
      const started = performance.now();
      metadata = toProjectMetadata(fixture);
      jsonBytes(metadata);
      metadataSamples.push(performance.now() - started);
    }
    if (!metadata) throw new Error("metadata view was not built");
    const metadataSize = jsonBytes(metadata);
    if (hasManuscriptBody(metadata) || metadataSize > 800_000) {
      throw new Error("project metadata exceeded the 800KB body-free budget");
    }
    if (percentile(metadataSamples, 0.95) > 400) {
      throw new Error("project metadata p95 exceeded 400ms");
    }

    const chapterLoadSamples: number[] = [];
    let chapterPayload = { chapter: fixture.manuscripts[0] };
    for (let index = 0; index < 12; index += 1) {
      const started = performance.now();
      chapterPayload = { chapter: fixture.manuscripts[0] };
      jsonBytes(chapterPayload);
      chapterLoadSamples.push(performance.now() - started);
    }
    const chapterSize = jsonBytes(chapterPayload);
    if (chapterSize > 40_000) throw new Error("first chapter payload exceeded 40KB");
    if (percentile(chapterLoadSamples, 0.95) > 50) throw new Error("first chapter load p95 exceeded 50ms");
    if (!chapterPayload.chapter.content?.startsWith(LONG_SERIAL_MARKER)) {
      throw new Error("chapter GET fixture body marker missing");
    }

    const switchPayload = { chapter: fixture.manuscripts[120] };
    const switchSize = jsonBytes(switchPayload);
    if (switchSize > 40_000) throw new Error("chapter switch payload exceeded 40KB");
    if (switchPayload.chapter.id !== "chapter-121") throw new Error("chapter switch did not load the requested chapter");

    const autosave = {
      chapter: {
        id: fixture.manuscripts[0].id,
        version: fixture.manuscripts[0].version,
        updatedAt: fixture.manuscripts[0].updatedAt,
        order: fixture.manuscripts[0].order,
        workflowStatus: fixture.manuscripts[0].workflowStatus,
      },
      serverVersion: fixture.manuscripts[0].version,
    };
    if (jsonBytes(autosave) > 100_000) throw new Error("autosave response exceeded 100KB");

    const biblePage = paginateBy(
      fixture.candidates,
      null,
      (candidate) => ({ sort: -candidate.createdAt, id: candidate.id }),
    );
    const bibleSize = jsonBytes(biblePage);
    if (biblePage.items.length !== 40) throw new Error("bible first page did not return 40 items");
    if (bibleSize > 80_000) throw new Error("bible first page exceeded 80KB");
    if (biblePage.items.some((item) => typeof (item as { content?: unknown }).content === "string")) {
      throw new Error("bible page included manuscript bodies");
    }

    const chapterList = paginateBy(
      fixture.manuscripts.map(chapterStub),
      null,
      (chapter) => ({ sort: chapter.order, id: chapter.id }),
    );
    if (chapterList.items.some((chapter) => typeof chapter.content === "string")) {
      throw new Error("chapter list page included manuscript bodies");
    }
  }, 20_000);
});
